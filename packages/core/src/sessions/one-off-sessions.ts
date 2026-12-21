/**
 * @mechanic one-off-sessions
 * @responsibility Run plain Claude Code sessions that belong to no workspace: start one in a folder, send, interrupt, answer permissions, close, and resume it later.
 * @hides A core service next to AgentService, not inside it. Hides the backend session lifecycle (start on the first message, resume by backend session id after a restart or a reopen, end it after 15 idle minutes and resume on the next message, start fresh with a notice when a resumed one dies before it reports in), the folder policy (inside home, trusted once), the plain session options (Claude Code's own tools and prompt, no drums tools), the append-only event log and its storage, the title taken from the first message, and the cost summed from the backend's usage with the same usage arithmetic tracking uses.
 * @interface Service: `create` with a folder (and `trust` once the user confirmed it) gives a session; `list` (open and recent) and `get` (with its log); `send` text, `interrupt`, `respondPermission`, `rename`, `close` and `reopen`. It emits `session.added`, `session.updated` (status, cost, last-active, title, open) and `session.event` (one appended log entry) on the event bus.
 * @dependsOn agent-backend, event-bus, one-off-session, tracking, trusted-folder
 * @rejected A hidden one-agent workspace per session with a 'plain' role: it reuses everything, but drags in the orchestrator, tasks, turn-checks and budget guards, and fills the workspace list. Also rejected: making AgentService's workspace optional, which puts a branch on every path that today assumes a workspace.
 * @invariant It never touches workspace services: no posts, tasks, artifacts, orchestrator, turn-checks or budget guards (r1).
 * @invariant Cost is recorded and no budget check ever blocks a session (r2).
 */
import type { OneOffSession, OneOffSessionId, PermissionDecision, SessionLogEntry, SessionLogEntryBody } from '@drums/protocol';
import { createTurns } from '../concurrency/turns.js';
import { ConflictError, InvalidError, NotFoundError, UntrustedFolderError } from '../errors.js';
import type { EventBus } from '../events/event-bus.js';
import type { AgentBackend, AgentEvent, AgentSession, AgentSessionOptions } from '../ports/agent-backend.js';
import type { Clock } from '../ports/clock.js';
import type { Folders } from '../ports/folders.js';
import type { Ids } from '../ports/ids.js';
import type { OneOffSessionStore } from '../ports/one-off-session-store.js';
import { addUsage, emptyUsage } from '../tracking/metrics.js';

/** The title until the first message gives it one. */
export const UNTITLED_SESSION = 'New session';
const TITLE_LENGTH = 60;
/** How long an open session may sit idle before its Claude Code process ends. The next message resumes it. */
export const IDLE_RELEASE_MS = 15 * 60_000;
/** What the log says when a resume failed and a fresh backend session took over. */
export const RESUME_LOST = "Couldn't resume the previous Claude session; started a fresh one. Earlier context isn't available to Claude.";

export interface OneOffSessionsDeps {
  store: OneOffSessionStore;
  backend: AgentBackend;
  events: EventBus;
  clock: Clock;
  ids: Ids;
  folders: Folders;
}

/** What only exists while the server runs. */
interface Live {
  session: AgentSession;
  /** Permission requests waiting on the user. */
  pending: Set<string>;
  /** Interrupt was pressed: the turn that ends next ended by it. */
  stopping: boolean;
  /** Closed or shutting down: whatever it still reports means nothing. */
  abandoned: boolean;
  /** Resumed by a stored backend session id, rather than started. */
  resumed: boolean;
  /** The backend reported its session id: it runs, so a resume worked. */
  heard: boolean;
  /** The last message sent, to send again if a fresh session takes over. */
  lastText?: string;
  /** Cancels the idle release that is due. */
  cancelIdle?: () => void;
}

export type OneOffSessions = ReturnType<typeof createOneOffSessions>;

/** The first line of the first message, cut short. */
export function titleFrom(text: string): string {
  const line = text.trim().split('\n')[0]?.trim() ?? '';
  if (!line) return UNTITLED_SESSION;
  return line.length > TITLE_LENGTH ? `${line.slice(0, TITLE_LENGTH - 1).trimEnd()}…` : line;
}

const busy = (session: OneOffSession) => session.status === 'working' || session.status === 'waiting-permission';
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Claude Code as if run in the folder: no drums prompt, tools or access rules. */
const plainOptions = (folder: string): AgentSessionOptions => ({ cwd: folder, prompt: '', tools: [], access: 'shell-and-files', plain: true });

/** A session whose folder is gone can't start or resume. */
class FolderGoneError extends Error {
  constructor(folder: string) {
    super(`The folder ${folder} no longer exists. Start a new session in another folder.`);
  }
}

/** Permission requests in a log that were never settled. */
const unsettled = (log: SessionLogEntry[]) => {
  const settled = new Set(log.flatMap((entry) => (entry.kind === 'permission-settled' ? [entry.id] : [])));
  return log.flatMap((entry) => (entry.kind === 'permission-requested' && !settled.has(entry.id) ? [entry.id] : []));
};

export function createOneOffSessions({ store, backend, events, clock, ids, folders }: OneOffSessionsDeps) {
  const live = new Map<OneOffSessionId, Live>();
  /** Sends, closes and the like, one at a time per session, so two messages can't both start a turn. */
  const inTurn = createTurns();
  const now = () => clock.now().toISOString();

  const required = async (id: OneOffSessionId) => {
    const session = await store.getSession(id);
    if (!session) throw new NotFoundError(`No session ${id}.`);
    return session;
  };

  const update = async (id: OneOffSessionId, change: (session: OneOffSession) => OneOffSession) => {
    const next = await store.updateSession(id, change);
    events.emit({ type: 'session.updated', session: next });
    return next;
  };

  const append = async (id: OneOffSessionId, body: SessionLogEntryBody): Promise<SessionLogEntry> => {
    const entry = await store.appendSessionEntry(id, { ...body, at: now() });
    events.emit({ type: 'session.event', session: id, entry });
    return entry;
  };

  /** Every request still waiting is answered by nobody now. */
  const expirePending = async (id: OneOffSessionId, state: Live) => {
    for (const request of [...state.pending]) await append(id, { kind: 'permission-settled', id: request, outcome: 'expired' });
    state.pending.clear();
  };

  const backToWork = (id: OneOffSessionId, state: Live) =>
    state.pending.size === 0 ? update(id, (s) => (s.status === 'waiting-permission' ? { ...s, status: 'working' } : s)) : undefined;

  const handle = async (id: OneOffSessionId, state: Live, event: AgentEvent): Promise<void> => {
    switch (event.type) {
      case 'tool-input-delta':
        return;
      case 'session':
        state.heard = true;
        // Set once: a resumed session goes on under the id it started with.
        await update(id, (s) => (s.backendSessionId ? s : { ...s, backendSessionId: event.sessionId }));
        return;
      case 'text':
        await append(id, { kind: 'assistant', text: event.text });
        return;
      case 'step':
        await append(id, { kind: 'tool', tool: event.tool, summary: event.summary });
        return;
      case 'permission.requested':
        state.pending.add(event.id);
        await append(id, { kind: 'permission-requested', id: event.id, tool: event.tool, title: event.title, detail: event.detail });
        await update(id, (s) => ({ ...s, status: 'waiting-permission' }));
        return;
      case 'permission.cancelled':
        if (!state.pending.delete(event.id)) return;
        await append(id, { kind: 'permission-settled', id: event.id, outcome: 'expired' });
        await backToWork(id, state);
        return;
      case 'turn.ended': {
        const outcome = state.stopping ? 'stopped' : event.outcome;
        state.stopping = false;
        await expirePending(id, state);
        const { error, until, usage } = event;
        await append(id, { kind: 'turn-ended', outcome, ...(error !== undefined && outcome === 'error' ? { error } : {}), ...(until ? { until } : {}), ...(usage ? { usage } : {}) });
        // Recorded, never checked against a budget (r2).
        await update(id, (s) => ({ ...s, status: outcome === 'error' ? 'error' : 'idle', cost: addUsage(s.cost, { usage }), lastActiveAt: now() }));
        idleLater(id, state);
        return;
      }
    }
  };

  /** After a quiet spell the Claude Code process ends; the session stays open, and the next message resumes it. */
  const idleLater = (id: OneOffSessionId, state: Live) => {
    state.cancelIdle?.();
    state.cancelIdle = clock.after(IDLE_RELEASE_MS, () => {
      state.cancelIdle = undefined;
      void inTurn(id, async () => {
        const current = await store.getSession(id);
        if (live.get(id) === state && current && !busy(current) && state.pending.size === 0) await shutDown(id);
      }).catch(() => undefined);
    });
  };

  /** Ends a backend session for good: nothing it reports counts any more. */
  const drop = (id: OneOffSessionId, state: Live) => {
    state.abandoned = true;
    state.cancelIdle?.();
    if (live.get(id) === state) live.delete(id);
    state.session.close();
  };

  /**
   * A resumed backend session died before it reported in: its transcript is gone (Claude Code deletes old ones)
   * or can't be read. A fresh one in the same folder takes over, and the log says the earlier context is lost.
   */
  const startFresh = (id: OneOffSessionId, state: Live) =>
    inTurn(id, async () => {
      const current = await store.getSession(id);
      if (!current?.open || !busy(current) || live.has(id)) return;
      await expirePending(id, state);
      try {
        if (!(await folders.isFolder(current.folder))) throw new FolderGoneError(current.folder);
        await append(id, { kind: 'notice', text: RESUME_LOST });
        // Cleared, so the fresh session's id is the one kept.
        const cleared = await update(id, (s) => {
          const next: OneOffSession = { ...s, status: 'working' };
          delete next.backendSessionId;
          return next;
        });
        const fresh = await opened(cleared);
        if (state.lastText !== undefined) {
          fresh.lastText = state.lastText;
          await fresh.session.send(state.lastText);
        }
      } catch (error) {
        await append(id, { kind: 'error', message: error instanceof FolderGoneError ? error.message : `Could not start a fresh session: ${message(error)}` });
        await update(id, (s) => ({ ...s, status: 'error', lastActiveAt: now() }));
      }
    });

  /** Runs for the life of a backend session. If it dies, the session shows an error and the next message resumes it. */
  const consume = async (id: OneOffSessionId, state: Live) => {
    let failure: string | undefined;
    let resumeFailed = false;
    try {
      for await (const event of state.session.events) {
        if (state.abandoned) return;
        // A resumed session that ends its turn before it reports in never ran.
        if (state.resumed && !state.heard && event.type === 'turn.ended') {
          resumeFailed = true;
          break;
        }
        await handle(id, state, event);
      }
    } catch (error) {
      failure = message(error);
    }
    if (state.abandoned) return;
    drop(id, state);
    if (resumeFailed || (state.resumed && !state.heard)) {
      await startFresh(id, state);
      return;
    }
    const current = await store.getSession(id);
    if (!current || (!busy(current) && failure === undefined)) return;
    await expirePending(id, state);
    await append(id, { kind: 'error', message: failure ?? 'The session ended unexpectedly.' });
    await update(id, (s) => ({ ...s, status: 'error', lastActiveAt: now() }));
  };

  /** The running backend session, started or resumed by its backend session id. */
  const opened = async (session: OneOffSession): Promise<Live> => {
    const running = live.get(session.id);
    if (running) return running;
    if (!(await folders.isFolder(session.folder))) throw new FolderGoneError(session.folder);
    const options = plainOptions(session.folder);
    const resumed = session.backendSessionId !== undefined;
    const started = session.backendSessionId ? await backend.resume(session.backendSessionId, options) : await backend.start(options);
    const state: Live = { session: started, pending: new Set(), stopping: false, abandoned: false, resumed, heard: false };
    live.set(session.id, state);
    void consume(session.id, state).catch(() => undefined);
    return state;
  };

  /** Stops following the backend session and ends it. A turn in progress ends as stopped. */
  const shutDown = async (id: OneOffSessionId) => {
    const state = live.get(id);
    if (!state) return;
    drop(id, state);
    const current = await store.getSession(id);
    if (!current || !busy(current)) return;
    await expirePending(id, state);
    await append(id, { kind: 'turn-ended', outcome: 'stopped' });
    await update(id, (s) => ({ ...s, status: 'idle' }));
  };

  const send = (id: OneOffSessionId, text: string): Promise<OneOffSession> =>
    inTurn(id, async () => {
      const session = await required(id);
      if (!session.open) throw new ConflictError('The session is closed: reopen it first.');
      if (busy(session)) throw new ConflictError('The session is still working: wait for it, or interrupt it first.');
      const first = session.title === UNTITLED_SESSION && session.cost.turns === 0 && !session.backendSessionId;
      await append(id, { kind: 'user', text });
      const working = await update(id, (s) => ({ ...s, status: 'working', lastActiveAt: now(), ...(first ? { title: titleFrom(text) } : {}) }));
      try {
        const state = await opened(working);
        state.cancelIdle?.();
        // A Stop that came as the last turn ended must not mark this one stopped.
        state.stopping = false;
        state.lastText = text;
        await state.session.send(text);
        return working;
      } catch (error) {
        await append(id, { kind: 'error', message: error instanceof FolderGoneError ? error.message : `Could not start the session: ${message(error)}` });
        return update(id, (s) => ({ ...s, status: 'error' }));
      }
    });

  const setOpen = (id: OneOffSessionId, open: boolean) =>
    inTurn(id, async () => {
      await required(id);
      // Closing frees the backend session; reopening resumes it with the next message.
      if (!open) await shutDown(id);
      return update(id, (s) => ({ ...s, open }));
    });

  const rename = async (id: OneOffSessionId, title: string) => {
    await required(id);
    const trimmed = title.trim();
    if (!trimmed) throw new InvalidError('A title cannot be empty.');
    return update(id, (s) => ({ ...s, title: trimmed }));
  };

  return {
    /**
     * A new session in `folder`, open as a tab. With `firstMessage`, its first turn starts right away.
     * The folder must lie inside the user's home, and be trusted: `trust` records that the user confirmed it.
     */
    async create(path: string, firstMessage?: string, { trust = false }: { trust?: boolean } = {}): Promise<OneOffSession> {
      const folder = await folders.realPath(path);
      if (!folder) throw new InvalidError(`${path} is not a folder.`);
      if (!(await folders.inHome(folder))) throw new InvalidError(`${folder} is outside your home folder: sessions only work inside it.`);
      if (!(await folders.trusted(folder))) {
        if (!trust) throw new UntrustedFolderError(`Trust ${folder}? Its .claude settings and hooks will apply.`);
        await folders.trust(folder);
      }
      const at = now();
      const session: OneOffSession = { id: ids.next(), folder, title: UNTITLED_SESSION, status: 'idle', open: true, cost: emptyUsage(), createdAt: at, lastActiveAt: at };
      await store.createSession(session);
      events.emit({ type: 'session.added', session });
      return firstMessage ? send(session.id, firstMessage) : session;
    },

    /** Open and closed ones, most recently active first. */
    async list(): Promise<OneOffSession[]> {
      return (await store.listSessions()).sort((a, b) => b.lastActiveAt.localeCompare(a.lastActiveAt));
    },

    /** The session with its whole log, for replay. */
    async get(id: OneOffSessionId): Promise<{ session: OneOffSession; log: SessionLogEntry[] }> {
      const session = await required(id);
      return { session, log: await store.listSessionEntries(id) };
    },

    send,

    /** Stops the turn in progress. Nothing to stop is no error. */
    async interrupt(id: OneOffSessionId): Promise<void> {
      const session = await required(id);
      const state = live.get(id);
      if (!state || !busy(session)) return;
      state.stopping = true;
      await state.session.interrupt();
    },

    async respondPermission(id: OneOffSessionId, request: string, decision: PermissionDecision): Promise<void> {
      await required(id);
      const state = live.get(id);
      if (!state?.pending.has(request) || !(await state.session.respondPermission(request, decision))) {
        throw new NotFoundError(`Nothing in session ${id} waits on ${request}.`);
      }
      state.pending.delete(request);
      await append(id, { kind: 'permission-settled', id: request, outcome: decision === 'allow' ? 'allowed' : 'denied' });
      await backToWork(id, state);
    },

    rename,
    /** Kept, so it can be reopened: only `open` changes, and its backend session ends. */
    close: (id: OneOffSessionId) => setOpen(id, false),
    reopen: (id: OneOffSessionId) => setOpen(id, true),

    /** What `PATCH` changes: the title, whether it is open, or both. */
    async update(id: OneOffSessionId, change: { title?: string | undefined; open?: boolean | undefined }): Promise<OneOffSession> {
      let session = await required(id);
      if (change.title !== undefined) session = await rename(id, change.title);
      if (change.open !== undefined && change.open !== session.open) session = await setOpen(id, change.open);
      return session;
    },

    /**
     * After a restart no backend session runs: a turn that was in progress is lost. Its session shows an error,
     * and the next message resumes it by its backend session id. Nobody can answer its permission requests any more.
     */
    async recover(): Promise<void> {
      for (const session of await store.listSessions()) {
        for (const request of unsettled(await store.listSessionEntries(session.id))) {
          await append(session.id, { kind: 'permission-settled', id: request, outcome: 'expired' });
        }
        if (!busy(session)) continue;
        await append(session.id, { kind: 'error', message: 'drums restarted during this turn. Send a message to carry on.' });
        await update(session.id, (s) => ({ ...s, status: 'error' }));
      }
    },

    /** Ends every running backend session, for shutdown, and expires what waited on the user. Their status stays as it is, for `recover`. */
    async closeAll(): Promise<void> {
      const running = [...live.entries()];
      for (const [id, state] of running) drop(id, state);
      for (const [id, state] of running) await expirePending(id, state).catch(() => undefined);
    },
  };
}
