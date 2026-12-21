import { z } from 'zod';
import { UsageTotals } from './metrics.js';
import { TurnUsage } from './usage.js';

/** Ends up in file paths and URLs, like the other ids. */
export const OneOffSessionId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/);
export type OneOffSessionId = z.infer<typeof OneOffSessionId>;

/** `waiting-permission`: a call waits on the user. `error`: the last turn or the backend failed, or its folder is gone; the next message tries again. */
export const OneOffSessionStatus = z.enum(['idle', 'working', 'waiting-permission', 'error']);
export type OneOffSessionStatus = z.infer<typeof OneOffSessionStatus>;

/**
 * @entity one-off-session
 * @holds One plain Claude Code session outside any workspace: id, folder, backend session id, title, status (idle, working, waiting for permission, error), open (shown as a tab) or closed, cost (usage and dollars), created and last-active times, and its append-only log of events (user messages, assistant text, tool calls and results, permission requests).
 * @invariant It has no workspace, no role, no tasks and no artifacts.
 * @invariant The folder is fixed at creation, and was inside the user's home and trusted then.
 * @invariant The backend session id is set after the first turn, and changes only when the old one can't be resumed: then the log says a fresh one started.
 * @invariant The log is append-only and cost only grows.
 * @invariant No budget ever blocks it.
 */
export const OneOffSession = z.object({
  id: OneOffSessionId,
  /** Absolute. */
  folder: z.string().min(1),
  /** Absent until the backend reports one; then what a restart resumes. */
  backendSessionId: z.string().min(1).optional(),
  title: z.string().min(1).max(200),
  status: OneOffSessionStatus,
  /** Shown as a tab. A closed session is kept, so it can be reopened. */
  open: z.boolean(),
  /** Summed from each turn's usage. A lower bound: a resumed session's first turn may report none, and a turn cut off by closing the tab reports none. */
  cost: UsageTotals,
  createdAt: z.iso.datetime(),
  lastActiveAt: z.iso.datetime(),
});
export type OneOffSession = z.infer<typeof OneOffSession>;

/** How a permission request ended: answered by the user, or `expired` when the turn it belonged to ended. */
export const SessionPermissionOutcome = z.enum(['allowed', 'denied', 'expired']);
export type SessionPermissionOutcome = z.infer<typeof SessionPermissionOutcome>;

/** One thing that happened in a session, as the chat replays it. */
export const SessionLogEntryBody = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('user'), text: z.string() }),
  z.object({ kind: z.literal('assistant'), text: z.string() }),
  /** A tool call, summarised: the backend reports the call, not its result. */
  z.object({ kind: z.literal('tool'), tool: z.string(), summary: z.string() }),
  z.object({ kind: z.literal('permission-requested'), id: z.string().min(1), tool: z.string(), title: z.string(), detail: z.string() }),
  z.object({ kind: z.literal('permission-settled'), id: z.string().min(1), outcome: SessionPermissionOutcome }),
  /** `stopped`: the user interrupted it. */
  z.object({
    kind: z.literal('turn-ended'),
    outcome: z.enum(['success', 'error', 'stopped', 'limited', 'ceiling']),
    error: z.string().optional(),
    until: z.string().optional(),
    usage: TurnUsage.optional(),
  }),
  /** The backend session died or could not start. */
  z.object({ kind: z.literal('error'), message: z.string() }),
  /** Something the user should know that is no failure, such as a fresh backend session in place of one that couldn't be resumed. */
  z.object({ kind: z.literal('notice'), text: z.string() }),
]);
export type SessionLogEntryBody = z.infer<typeof SessionLogEntryBody>;

export const SessionLogEntry = z.intersection(z.object({ seq: z.number().int().positive(), at: z.iso.datetime() }), SessionLogEntryBody);
export type SessionLogEntry = z.infer<typeof SessionLogEntry>;
export type SessionLogDraft = SessionLogEntryBody & { at: string };

// API

/**
 * `message`: the first thing to say, sent right away. Without it the session waits for one.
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

/** One session with its whole log, oldest entry first, for replay. */
export const SessionDetail = z.object({ session: OneOffSession, log: z.array(SessionLogEntry) });
export type SessionDetail = z.infer<typeof SessionDetail>;

export const SendSessionMessageRequest = z.object({ text: z.string().trim().min(1).max(100_000) });
export type SendSessionMessageRequest = z.infer<typeof SendSessionMessageRequest>;

/** Rename, close (`open: false`) or reopen (`open: true`). */
export const UpdateSessionRequest = z
  .object({ title: z.string().trim().min(1).max(200).optional(), open: z.boolean().optional() })
  .refine((body) => body.title !== undefined || body.open !== undefined, 'Nothing to change.');
export type UpdateSessionRequest = z.infer<typeof UpdateSessionRequest>;

/** `GET /api/folders`: absolute folders a new session may start in, offered as quick picks. Today the repos in `config.json`. */
export const FolderList = z.array(z.string().min(1));
export type FolderList = z.infer<typeof FolderList>;
