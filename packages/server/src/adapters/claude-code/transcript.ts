/**
 * @mechanic claude-code-cli
 * Reading Claude Code's transcript of a conversation: what it says, and following it as it grows.
 */
import { open, stat } from 'node:fs/promises';
import type { TranscriptFacts, TranscriptWatch } from '@drums/core';

/**
 * @entity claude-transcript
 * @holds Claude Code's own record of a session, outside drums: one JSONL file per session id in the folder's project directory under `~/.claude/projects`. The lines drums reads: `user` and `assistant` (with `message.usage`, `timestamp`), `cost-state` (`totalCostUSD`, `modelUsage`) and `ai-title`.
 * @invariant Written by Claude Code only; drums never writes, moves or deletes it.
 * @invariant Its format is undocumented and may change: every field is optional to the reader.
 */
type TranscriptLine = Record<string, unknown>;

type Tokens = TranscriptFacts['tokens'];

/** How an assistant message ends a turn: anything else (`tool_use`, none yet) means the turn goes on. */
const TURN_ENDS: readonly string[] = ['end_turn', 'stop_sequence', 'max_tokens', 'refusal'];
/** A user line that is not a prompt: the CLI's note that the user pressed Esc. */
const INTERRUPTED = '[Request interrupted';
/** User lines the CLI writes for slash commands: no prompt, and no turn. */
const COMMAND_PREFIXES = ['<command-', '<local-command-'];

const record = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
const count = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0);
const zero = (): Tokens => ({ inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0 });

const tokensOf = (usage: Record<string, unknown>): Tokens => ({
  inputTokens: count(usage.input_tokens),
  outputTokens: count(usage.output_tokens),
  cacheReadTokens: count(usage.cache_read_input_tokens),
  cacheCreationTokens: count(usage.cache_creation_input_tokens),
});

const add = (a: Tokens, b: Tokens, sign = 1): Tokens => ({
  inputTokens: a.inputTokens + sign * b.inputTokens,
  outputTokens: a.outputTokens + sign * b.outputTokens,
  cacheReadTokens: a.cacheReadTokens + sign * b.cacheReadTokens,
  cacheCreationTokens: a.cacheCreationTokens + sign * b.cacheCreationTokens,
});

/** A user message's text, and whether it is only tool results. */
const userContent = (content: unknown): { text?: string; toolResult: boolean } => {
  if (typeof content === 'string') return { text: content, toolResult: false };
  if (!Array.isArray(content)) return { toolResult: false };
  const blocks = content.map(record).filter((block) => block !== undefined);
  const texts = blocks.flatMap((block) => (block.type === 'text' && typeof block.text === 'string' ? [block.text] : []));
  if (texts.length > 0) return { text: texts.join('\n'), toolResult: false };
  return { toolResult: blocks.some((block) => block.type === 'tool_result') };
};

/**
 * Reads a transcript chunk by chunk, in any split, into its facts. Unknown line types, unknown fields and broken
 * lines are skipped.
 *
 * Working or idle comes from the last `user` or `assistant` line of the main conversation:
 * - a prompt, or tool results going back to the model: working;
 * - an assistant message that ends the turn (`stop_reason` end_turn, stop_sequence, max_tokens or refusal): idle;
 * - any other assistant message (a tool call, or one still streaming): working;
 * - the CLI's "[Request interrupted…" note: idle.
 * Slash-command lines, meta lines and subagent (sidechain) lines don't change it. A permission prompt shows as
 * working: the transcript doesn't record that the CLI waits for the user.
 */
export function createTranscriptReader() {
  let rest = Buffer.alloc(0);
  /** Claude Code writes one line per content block, each repeating the call's usage: so each call counts once, by message id. */
  let calls = new Map<string, Tokens>();
  let tokens = zero();
  let turns = 0;
  let costUsd: number | undefined;
  let firstPrompt: string | undefined;
  let lastActiveMs: number | undefined;
  let activity: TranscriptFacts['activity'];
  let lines = 0;

  const seen = (timestamp: unknown) => {
    const at = typeof timestamp === 'string' ? Date.parse(timestamp) : Number.NaN;
    if (Number.isFinite(at) && (lastActiveMs === undefined || at > lastActiveMs)) lastActiveMs = at;
  };

  const assistant = (line: TranscriptLine, main: boolean) => {
    const message = record(line.message);
    if (!message) return;
    const usage = record(message.usage);
    if (usage) {
      const key = typeof message.id === 'string' ? message.id : typeof line.uuid === 'string' ? line.uuid : `#${lines}`;
      const next = tokensOf(usage);
      const before = calls.get(key);
      if (before) tokens = add(tokens, before, -1);
      tokens = add(tokens, next);
      calls.set(key, next);
    }
    seen(line.timestamp);
    if (main) activity = typeof message.stop_reason === 'string' && TURN_ENDS.includes(message.stop_reason) ? 'idle' : 'working';
  };

  const user = (line: TranscriptLine, main: boolean) => {
    if (line.isMeta === true) return;
    const { text, toolResult } = userContent(record(line.message)?.content);
    if (text === undefined) {
      if (toolResult && main) {
        seen(line.timestamp);
        activity = 'working';
      }
      return;
    }
    const trimmed = text.trim();
    if (!trimmed || COMMAND_PREFIXES.some((prefix) => trimmed.startsWith(prefix))) return;
    seen(line.timestamp);
    if (trimmed.startsWith(INTERRUPTED)) {
      if (main) activity = 'idle';
      return;
    }
    if (!main) return;
    turns += 1;
    firstPrompt ??= trimmed;
    activity = 'working';
  };

  const read = (text: string) => {
    lines += 1;
    let line: TranscriptLine | undefined;
    try {
      line = record(JSON.parse(text));
    } catch {
      return;
    }
    if (!line) return;
    const main = line.isSidechain !== true;
    if (line.type === 'assistant') assistant(line, main);
    else if (line.type === 'user') user(line, main);
    else if (line.type === 'cost-state' && typeof line.totalCostUSD === 'number' && Number.isFinite(line.totalCostUSD) && line.totalCostUSD >= 0) costUsd = line.totalCostUSD;
  };

  return {
    /** Takes the next bytes of the file: a line split across chunks is read once it is whole. */
    push(chunk: Buffer) {
      let data = rest.length > 0 ? Buffer.concat([rest, chunk]) : chunk;
      let newline = data.indexOf(0x0a);
      while (newline !== -1) {
        const text = data.subarray(0, newline).toString('utf8').trim();
        if (text) read(text);
        data = data.subarray(newline + 1);
        newline = data.indexOf(0x0a);
      }
      rest = Buffer.from(data);
    },

    facts(): TranscriptFacts {
      return {
        tokens: { ...tokens },
        turns,
        ...(costUsd !== undefined ? { costUsd } : {}),
        ...(firstPrompt !== undefined ? { firstPrompt } : {}),
        ...(lastActiveMs !== undefined ? { lastActiveAt: new Date(lastActiveMs).toISOString() } : {}),
        ...(activity ? { activity } : {}),
      };
    },

    /** Forgets everything, for a file that was replaced. */
    reset() {
      rest = Buffer.alloc(0);
      calls = new Map();
      tokens = zero();
      turns = 0;
      costUsd = undefined;
      firstPrompt = undefined;
      lastActiveMs = undefined;
      activity = undefined;
      lines = 0;
    },
  };
}

/** How often a followed transcript is looked at: also the most often its facts are told. */
export const TRANSCRIPT_POLL_MS = 1_000;
const CHUNK_BYTES = 1 << 20;

/**
 * Follows a transcript by polling: `locate` finds the file (nothing while there is none yet), each look reads what
 * was appended since the last, and `changed` hears the facts when they differ from the last told, again if it
 * rejected. Polling, not
 * `fs.watch`: it works the same for a file that doesn't exist yet, and on every platform.
 */
export function followTranscript(locate: () => Promise<string | undefined>, changed: (facts: TranscriptFacts) => Promise<void> | void, { pollMs = TRANSCRIPT_POLL_MS } = {}): TranscriptWatch {
  const reader = createTranscriptReader();
  let path: string | undefined;
  let offset = 0;
  let told = '';
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const readNew = async (file: string) => {
    const size = (await stat(file)).size;
    if (size < offset) {
      reader.reset();
      offset = 0;
    }
    if (size === offset) return;
    const handle = await open(file, 'r');
    try {
      while (offset < size) {
        const buffer = Buffer.alloc(Math.min(CHUNK_BYTES, size - offset));
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, offset);
        if (bytesRead === 0) break;
        reader.push(buffer.subarray(0, bytesRead));
        offset += bytesRead;
      }
    } finally {
      await handle.close();
    }
  };

  const look = async () => {
    try {
      path ??= await locate();
      if (!path) return;
      await readNew(path);
    } catch {
      // Gone or unreadable for now: the next look tries again.
      path = undefined;
      return;
    }
    const facts = reader.facts();
    const key = JSON.stringify(facts);
    if (key === told) return;
    told = key;
    try {
      await changed(facts);
    } catch {
      // Not taken in: told again on the next look.
      told = '';
    }
  };

  let looking: Promise<void> = Promise.resolve();
  const loop = () => {
    looking = look().finally(() => {
      if (stopped) return;
      timer = setTimeout(loop, pollMs);
      // Following a transcript never keeps the server alive.
      timer.unref?.();
    });
  };
  loop();

  return {
    async stop() {
      if (stopped) return;
      stopped = true;
      clearTimeout(timer);
      await looking;
      await look();
    },
  };
}
