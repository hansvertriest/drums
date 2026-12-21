/**
 * @mechanic agent-backend
 * @responsibility Run an agent's session on a backend: start it, send messages, interrupt a turn, and stream its session events.
 * @hides The backend SDK (the Claude Agent SDK query, with partial messages on) and how its stream maps to session events.
 * @interface `start` or `resume` a session; it streams `AgentEvent`s, among them generic `tool-input-delta`s, and takes `send`, `interrupt` and `respondPermission`. New: a plain session option, where the backend uses Claude Code's own system prompt, built-in tools and the folder's settings, with no bound drums tools.
 * @rejected A backend-specific 'post-delta' session event: ties the port to drums' post tool, which is reply-streaming's knowledge.
 */
import type { PermissionDecision, ToolId, TurnUsage } from '@drums/protocol';
import type { z } from 'zod';

/** What a session reports while it runs. */
export type AgentEvent =
  /** The backend's id for this session, stored so the agent can resume. */
  | { type: 'session'; sessionId: string }
  /**
   * A tool call. `writes` holds the files it is known to write: relative to the session's
   * working directory when inside it, absolute when not. Best effort for a shell command.
   */
  | { type: 'step'; tool: string; summary: string; writes?: string[] }
  | { type: 'text'; text: string }
  /**
   * A tool call's input while the model is still writing it: `partialJson` is all of it so far, so it only grows
   * within one `toolUseId`. Generic: which tool matters, and what its input means, is for core to know (rule r3).
   * The finished call still arrives as a `step`.
   */
  | { type: 'tool-input-delta'; toolUseId: string; toolName: string; partialJson: string }
  /** A call only the user can decide. The turn waits for `respondPermission`. */
  | { type: 'permission.requested'; id: string; tool: string; title: string; detail: string }
  /** The backend stopped waiting for that answer, because its turn was cancelled. */
  | { type: 'permission.cancelled'; id: string }
  /**
   * `usage` is what this turn alone cost, when the backend can tell. `limited`: the account's usage limit
   * stopped it, and the same session can carry on after `until` (when known). `ceiling`: it made the
   * `maxTurns` model calls it was allowed.
   */
  | { type: 'turn.ended'; outcome: 'success' | 'error' | 'limited' | 'ceiling'; error?: string; until?: string; usage?: TurnUsage };

export interface ToolCallResult {
  text: string;
  isError?: boolean;
}

/** A registered tool tied to one agent, so attribution is automatic. Validates its own input. */
export interface BoundTool {
  id: ToolId;
  description: string;
  input: z.ZodObject<z.ZodRawShape>;
  call(args: unknown): Promise<ToolCallResult>;
}

/**
 * What a session can touch besides its tools.
 * - `tools-only`: exactly `tools`, and everything else is denied.
 * - `shell-and-files`: everything the user's own agent setup has: shell, files, web, MCP servers, skills and
 *   plugins. The backend decides what it approves by itself, and sends the rest as `permission.requested`.
 *   The folder is not a security boundary.
 */
export type SystemAccess = 'tools-only' | 'shell-and-files';

export interface AgentSessionOptions {
  cwd: string;
  /** The role prompt, which carries the artifact contract. */
  prompt: string;
  /** The tools drums gives this session. */
  tools: BoundTool[];
  access: SystemAccess;
  /** The role writes designs: its edits pass without asking only in the designs folder (Q10). */
  writesDesigns?: boolean;
  /** The most model calls a turn may make. None means no limit. */
  maxTurns?: number;
  /**
   * Asked before every file edit and shell call, for a reopened agent: why it may not change code right now,
   * or undefined if it may (spec §4.1). Absent: nothing beyond the usual permissions.
   */
  editsBlocked?: () => Promise<string | undefined>;
  /**
   * A plain Claude Code session, as if run in `cwd` (a one-off session): Claude Code's own system prompt and
   * built-in tools, the user's and the folder's settings and CLAUDE.md, and the default permission mode, where
   * every call that needs approval comes as `permission.requested`. `prompt`, `tools`, `access`, `writesDesigns`
   * and `editsBlocked` don't apply: no drums tools are bound.
   */
  plain?: boolean;
}

export interface AgentSession {
  readonly events: AsyncIterable<AgentEvent>;
  send(message: string): Promise<void>;
  interrupt(): Promise<void>;
  /** Answers a `permission.requested`. False if nothing is waiting under that id. */
  respondPermission(id: string, decision: PermissionDecision): Promise<boolean>;
  close(): void;
}

export interface AgentBackend {
  start(options: AgentSessionOptions): Promise<AgentSession>;
  resume(sessionId: string, options: AgentSessionOptions): Promise<AgentSession>;
}
