import { z } from 'zod';
import { UsageTotals } from './metrics.js';

/** Ends up in file paths and URLs, like the other ids. */
export const OneOffSessionId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/);
export type OneOffSessionId = z.infer<typeof OneOffSessionId>;

/**
 * Whether a terminal runs. `exited`: none runs, and the next attach starts it, resuming the conversation.
 * `error`: it couldn't start, or Claude Code exited right away (a failed resume); `error` on the session says why.
 */
export const OneOffSessionStatus = z.enum(['running', 'exited', 'error']);
export type OneOffSessionStatus = z.infer<typeof OneOffSessionStatus>;

/** Best effort, while it runs: is Claude Code working on a turn, or waiting for the user? */
export const OneOffSessionActivity = z.enum(['working', 'idle']);
export type OneOffSessionActivity = z.infer<typeof OneOffSessionActivity>;

/**
 * @entity one-off-session
 * @holds One plain Claude Code session outside any workspace: id, folder, the Claude session id (a uuid drums generates at creation), title, status (running, exited, error, with the reason for an error), whether its conversation has begun (Claude Code had a transcript of it) and a best-effort activity (working or idle) while running, open (shown as a tab) or closed, cost (tokens, and dollars as a lower bound, counting every conversation it had), what earlier conversations cost (`pastCost`, set when the user starts fresh or Claude Code moves on), created and last-active times. No event log and no permission state: the conversation lives in Claude Code's own transcript.
 * @invariant It has no workspace, no role, no tasks and no artifacts.
 * @invariant The folder is fixed at creation, and was inside the user's home and trusted then.
 * @invariant The Claude session id is set at creation, and changes only when the user starts fresh or when Claude Code moves the running terminal to another conversation (`/clear`, an in-terminal `/resume`); a reopen or a restart resumes the id it has.
 * @invariant Status says whether a terminal runs, not what the user sees: exited and error mean the next attach starts it again.
 * @invariant Cost only grows; no budget ever blocks it.
 */
export const OneOffSession = z.object({
  id: OneOffSessionId,
  /** Absolute. */
  folder: z.string().min(1),
  /** The conversation's id in Claude Code: `--session-id` starts it, `--resume` carries it on. */
  claudeSessionId: z.string().min(1).max(128),
  title: z.string().min(1).max(200),
  status: OneOffSessionStatus,
  /** Why it is in `error`. */
  error: z.string().optional(),
  /** Only while it runs, and only once the transcript tells. */
  activity: OneOffSessionActivity.optional(),
  /**
   * Claude Code has had a transcript of its conversation: a start that finds none can't carry it on, and is an
   * error rather than an empty new conversation. Cleared when the user starts fresh.
   */
  begun: z.boolean().optional(),
  /** Shown as a tab. A closed session is kept, so it can be reopened. */
  open: z.boolean(),
  /** Tokens as Claude Code's transcript has them. Dollars are the last total it wrote down, so at least that much. */
  cost: UsageTotals,
  /** What the conversations it left cost (started fresh, or moved on from by `/clear` or `/resume`): `cost` counts it, and adds the current conversation's transcript to it. */
  pastCost: UsageTotals.optional(),
  createdAt: z.iso.datetime(),
  lastActiveAt: z.iso.datetime(),
});
export type OneOffSession = z.infer<typeof OneOffSession>;

// API

/**
 * `message`: the first thing to say, given to Claude Code as it starts. Without it Claude Code waits for the user.
 * `trust`: the user confirmed the folder, so it is remembered as trusted. An untrusted folder is refused with 409 and code `untrusted-folder`.
 */
export const CreateSessionRequest = z.object({
  folder: z.string().trim().min(1).max(4096),
  message: z.string().trim().min(1).max(100_000).optional(),
  trust: z.literal(true).optional(),
});
export type CreateSessionRequest = z.infer<typeof CreateSessionRequest>;

/** Open ones and closed ones, most recently active first. */
export const SessionList = z.array(OneOffSession);
export type SessionList = z.infer<typeof SessionList>;

/** Rename, close (`open: false`) or reopen (`open: true`). */
export const UpdateSessionRequest = z
  .object({ title: z.string().trim().min(1).max(200).optional(), open: z.boolean().optional() })
  .refine((body) => body.title !== undefined || body.open !== undefined, 'Nothing to change.');
export type UpdateSessionRequest = z.infer<typeof UpdateSessionRequest>;

/** `GET /api/folders`: absolute folders a new session may start in, offered as quick picks. Today the repos in `config.json`. */
export const FolderList = z.array(z.string().min(1));
export type FolderList = z.infer<typeof FolderList>;
