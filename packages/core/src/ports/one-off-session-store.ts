import type { OneOffSession, OneOffSessionId } from '@drums/protocol';

/** One-off sessions. Apart from the workspace `Store`: a session belongs to no workspace. */
export interface OneOffSessionStore {
  listSessions(): Promise<OneOffSession[]>;
  getSession(id: OneOffSessionId): Promise<OneOffSession | undefined>;
  /** Throws if the id is taken. */
  createSession(session: OneOffSession): Promise<void>;
  /** Read, change and write, one at a time per session. Throws if there is no such session. */
  updateSession(id: OneOffSessionId, change: (session: OneOffSession) => OneOffSession): Promise<OneOffSession>;
}
