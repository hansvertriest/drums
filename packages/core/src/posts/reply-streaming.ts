/**
 * @mechanic reply-streaming
 * @responsibility Turn the input an agent is streaming into its post tool into post-drafting domain events scoped to that agent.
 * @hides Which tool is the reply (the post tool) and which field holds its text, extracting that field from partial JSON as it grows, and throttling emits (at most every ~100 ms, or at once at a sentence boundary).
 * @interface `toolInput` takes an agent's `tool-input-delta` session events, `ended` drops its draft when its turn ends; `post.drafting` events {workspace, agent, draftId, text so far} go on the event bus. Nothing for other tools.
 * @dependsOn agent-backend, agent-tools, event-bus, post-draft
 * @rejected Parsing the post tool's input inside the Claude adapter: the adapter would learn drums' tool names and fields.
 * @rejected Streaming all assistant text: that text is internal, replies are posts.
 */
import type { AgentId, WorkspaceId } from '@drums/protocol';
import type { EventBus } from '../events/event-bus.js';
import type { AgentEvent } from '../ports/agent-backend.js';
import type { Clock } from '../ports/clock.js';
import { postTool } from '../tools/post.js';

/** The reply is the post tool's message (rule r3: nothing else knows this). */
const REPLY_TOOL = postTool.id;
const REPLY_FIELD = 'message' satisfies keyof typeof postTool.input.shape;

const DEFAULT_THROTTLE_MS = 100;
/** A sentence just ended in what came in since the last emit: worth sending at once, so speech can start. */
const SENTENCE_END = /[.!?…:;](?:\s|$)|\n/;

const ESCAPES: Readonly<Record<string, string>> = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };
const HEX4 = /^[0-9a-fA-F]{4}$/;

/**
 * Reads the JSON string starting after its opening quote at `from`, as far as it goes. `complete` is false when the
 * input ends first; an escape cut short is left out, so the text only grows as more arrives.
 */
function readString(json: string, from: number): { text: string; end: number; complete: boolean } {
  let text = '';
  let i = from;
  while (i < json.length) {
    const char = json[i]!;
    if (char === '"') return { text, end: i + 1, complete: true };
    if (char !== '\\') {
      text += char;
      i += 1;
      continue;
    }
    const escape = json[i + 1];
    if (escape === undefined) break;
    if (escape !== 'u') {
      text += ESCAPES[escape] ?? escape;
      i += 2;
      continue;
    }
    const hex = json.slice(i + 2, i + 6);
    if (!HEX4.test(hex)) break;
    const code = parseInt(hex, 16);
    // Half a surrogate pair waits for its other half.
    if (code >= 0xd800 && code <= 0xdbff) {
      const low = json.slice(i + 6, i + 12);
      if (!/^\\u[dD][c-fC-F][0-9a-fA-F]{2}$/.test(low)) break;
      text += String.fromCharCode(code, parseInt(low.slice(2), 16));
      i += 12;
      continue;
    }
    text += String.fromCharCode(code);
    i += 6;
  }
  return { text, end: json.length, complete: false };
}

/** Skips the value at `from` (not a string): an object, array or literal. Undefined if the input ends first. */
function skipValue(json: string, from: number): number | undefined {
  let depth = 0;
  let i = from;
  while (i < json.length) {
    const char = json[i]!;
    if (char === '"') {
      const string = readString(json, i + 1);
      if (!string.complete) return undefined;
      i = string.end;
      continue;
    }
    if (char === '{' || char === '[') depth += 1;
    else if (char === '}' || char === ']') {
      if (depth === 0) return i;
      depth -= 1;
    } else if (char === ',' && depth === 0) return i;
    i += 1;
  }
  return undefined;
}

/**
 * The top-level string field `key` of a JSON object that may be cut off anywhere, as much of it as has arrived.
 * Undefined while the field hasn't started, or when it isn't a string.
 */
export function partialStringField(json: string, key: string): string | undefined {
  const skipSpace = (from: number) => {
    let i = from;
    while (i < json.length && /\s/.test(json[i]!)) i += 1;
    return i;
  };
  let i = skipSpace(0);
  if (json[i] !== '{') return undefined;
  i += 1;
  for (;;) {
    i = skipSpace(i);
    if (json[i] === ',') i = skipSpace(i + 1);
    if (json[i] !== '"') return undefined;
    const name = readString(json, i + 1);
    if (!name.complete) return undefined;
    i = skipSpace(name.end);
    if (json[i] !== ':') return undefined;
    i = skipSpace(i + 1);
    if (i >= json.length) return undefined;
    if (name.text === key) return json[i] === '"' ? readString(json, i + 1).text : undefined;
    if (json[i] === '"') {
      const value = readString(json, i + 1);
      if (!value.complete) return undefined;
      i = value.end;
    } else {
      const end = skipValue(json, i);
      if (end === undefined) return undefined;
      i = end;
    }
  }
}

export interface ReplyStreamingDeps {
  events: EventBus;
  clock: Clock;
  /** At most one emit per this many ms per draft, unless a sentence just ended. */
  throttleMs?: number;
}

interface Draft {
  draftId: string;
  /** The text most recently read from the input. */
  text: string;
  /** What the last emit carried. */
  sent: string;
  sentAt: number;
  cancelFlush?: (() => void) | undefined;
}

export type ReplyStreaming = ReturnType<typeof createReplyStreaming>;

export function createReplyStreaming({ events, clock, throttleMs = DEFAULT_THROTTLE_MS }: ReplyStreamingDeps) {
  /** One draft per agent at a time: a new post call replaces the one before. */
  const drafts = new Map<string, Draft>();
  const keyOf = (workspace: WorkspaceId, agent: AgentId) => `${workspace}\u0000${agent}`;

  const emit = (workspace: WorkspaceId, agent: AgentId, draft: Draft) => {
    draft.cancelFlush?.();
    draft.cancelFlush = undefined;
    draft.sent = draft.text;
    draft.sentAt = clock.now().getTime();
    events.emit({ type: 'post.drafting', workspace, agent, draftId: draft.draftId, text: draft.text });
  };

  const drop = (key: string) => {
    drafts.get(key)?.cancelFlush?.();
    drafts.delete(key);
  };

  return {
    /** A session event of `agent`'s: only the post tool's deltas matter. */
    toolInput(workspace: WorkspaceId, agent: AgentId, event: Extract<AgentEvent, { type: 'tool-input-delta' }>): void {
      if (event.toolName !== REPLY_TOOL) return;
      const key = keyOf(workspace, agent);
      let draft = drafts.get(key);
      if (draft?.draftId !== event.toolUseId) {
        drop(key);
        draft = { draftId: event.toolUseId, text: '', sent: '', sentAt: -Infinity };
        drafts.set(key, draft);
      }
      const text = partialStringField(event.partialJson, REPLY_FIELD);
      // Cumulative and growing only: anything else is no news.
      if (text === undefined || text.length <= draft.text.length || !text.startsWith(draft.text)) return;
      draft.text = text;
      const wait = draft.sentAt + throttleMs - clock.now().getTime();
      if (wait <= 0 || SENTENCE_END.test(text.slice(draft.sent.length))) return emit(workspace, agent, draft);
      const current = draft;
      draft.cancelFlush ??= clock.after(wait, () => {
        current.cancelFlush = undefined;
        if (drafts.get(key) === current && current.text !== current.sent) emit(workspace, agent, current);
      });
    },

    /** `agent`'s turn is over: its post landed, or it never will. */
    ended(workspace: WorkspaceId, agent: AgentId): void {
      drop(keyOf(workspace, agent));
    },
  };
}
