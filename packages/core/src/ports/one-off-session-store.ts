import type { OneOffSession, OneOffSessionId, SessionLogDraft, SessionLogEntry } from '@drums/protocol';

/** One-off sessions and their logs. Apart from the workspace `Store`: a session belongs to no workspace. */
export interface OneOffSessionStore {
  listSessions(): Promise<OneOffSession[]>;
  getSession(id: OneOffSessionId): Promise<OneOffSession | undefined>;
  /** Throws if the id is taken. */
  createSession(session: OneOffSession): Promise<void>;
  /** Read, change and write, one at a time per session. Throws if there is no such session. */
  updateSession(id: OneOffSessionId, change: (session: OneOffSession) => OneOffSession): Promise<OneOffSession>;
  /** Gives the entry the next number. Append-only. */
  appendSessionEntry(id: OneOffSessionId, entry: SessionLogDraft): Promise<SessionLogEntry>;
  /** Oldest first. */
  listSessionEntries(id: OneOffSessionId): Promise<SessionLogEntry[]>;
}
