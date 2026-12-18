import type { AgentEvent } from '@drums/core';
import type { TurnUsage } from '@drums/protocol';
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { writtenFiles } from './file-writes.js';
import { usageLimit } from './usage-limit.js';

const SUMMARY_LENGTH = 120;

/** The server name goes in tool names: `mcp__drums__post`. */
export const SERVER_NAME = 'drums';
const qualifiedPrefix = `mcp__${SERVER_NAME}__`;

export const qualifiedToolName = (id: string) => `${qualifiedPrefix}${id}`;

const toolName = (name: string) => (name.startsWith(qualifiedPrefix) ? name.slice(qualifiedPrefix.length) : name);

/** A line for the Steps view. Big values like a whole artifact's HTML are cut short. */
export function summarize(input: unknown, length = SUMMARY_LENGTH): string {
  if (typeof input !== 'object' || input === null) return '';
  return Object.entries(input)
    .map(([key, value]) => `${key}: ${typeof value === 'string' ? value : JSON.stringify(value)}`)
    .join(' · ')
    .replace(/\s+/g, ' ')
    .slice(0, length);
}

function fromAssistant(message: Extract<SDKMessage, { type: 'assistant' }>, cwd: string): AgentEvent[] {
  return message.message.content.flatMap((block): AgentEvent[] => {
    if (block.type === 'text' && block.text.trim()) return [{ type: 'text', text: block.text }];
    if (block.type !== 'tool_use') return [];
    const writes = writtenFiles(cwd, block.name, block.input);
    return [{ type: 'step', tool: toolName(block.name), summary: summarize(block.input), ...(writes.length > 0 ? { writes } : {}) }];
  });
}

export type Result = Extract<SDKMessage, { type: 'result' }>;

/** What a session knows besides the message itself. */
export interface TurnContext {
  measure?: (result: Result) => TurnUsage | undefined;
  /** When the last rate-limit event said the limit resets, in seconds or ms since the epoch. */
  resetsAt?: number | undefined;
  now?: Date;
}

function fromResult(message: Result, { measure, resetsAt, now = new Date() }: TurnContext): AgentEvent {
  const usage = measure?.(message);
  const withUsage = usage ? { usage } : {};
  if (message.subtype === 'success' && !message.is_error) return { type: 'turn.ended', outcome: 'success', ...withUsage };
  if (message.subtype === 'error_max_turns') return { type: 'turn.ended', outcome: 'ceiling', ...withUsage };
  const error =
    message.subtype === 'success' ? message.result : message.errors.join('\n') || `The turn ended with ${message.subtype}.`;
  // The usage limit is no failure: the turn waits for the reset. core never sees the CLI's wording.
  const limit = usageLimit(error, now, resetsAt);
  if (limit) return { type: 'turn.ended', outcome: 'limited', ...(limit.until ? { until: limit.until } : {}), ...withUsage };
  return { type: 'turn.ended', outcome: 'error', error, ...withUsage };
}

/** Everything drums cares about in the SDK's stream. All SDK message shapes stay in this file. */
export function toAgentEvents(message: SDKMessage, cwd: string, context: TurnContext = {}): AgentEvent[] {
  if (message.type === 'system' && message.subtype === 'init') return [{ type: 'session', sessionId: message.session_id }];
  if (message.type === 'system' && message.subtype === 'permission_denied') {
    return [{ type: 'step', tool: 'denied', summary: `${toolName(message.tool_name)}: ${message.decision_reason ?? 'refused by the permission check'}`.slice(0, SUMMARY_LENGTH) }];
  }
  if (message.type === 'assistant') return fromAssistant(message, cwd);
  if (message.type === 'result') return [fromResult(message, context)];
  return [];
}

type StreamEvent = Extract<SDKMessage, { type: 'stream_event' }>['event'];

/**
 * Follows the partial messages of one session's stream, and turns each tool call's input as it grows into a
 * `tool-input-delta` with all of it so far. Other partial events are ignored: the whole assistant message still
 * arrives and makes the `text` and `step` events. A subagent's stream is left out, as its blocks share indexes.
 */
export function createToolInputStream() {
  /** The tool calls of the message being streamed, by content block index. */
  let blocks = new Map<number, { id: string; name: string; json: string }>();

  const fromEvent = (event: StreamEvent): AgentEvent[] => {
    if (event.type === 'message_start') blocks = new Map();
    if (event.type === 'content_block_start' && event.content_block.type === 'tool_use') {
      blocks.set(event.index, { id: event.content_block.id, name: toolName(event.content_block.name), json: '' });
    }
    if (event.type !== 'content_block_delta' || event.delta.type !== 'input_json_delta' || !event.delta.partial_json) return [];
    const block = blocks.get(event.index);
    if (!block) return [];
    block.json += event.delta.partial_json;
    return [{ type: 'tool-input-delta', toolUseId: block.id, toolName: block.name, partialJson: block.json }];
  };

  return {
    events(message: SDKMessage): AgentEvent[] {
      if (message.type !== 'stream_event' || message.parent_tool_use_id !== null) return [];
      return fromEvent(message.event);
    },
  };
}
