/**
 * @mechanic one-off-sessions
 * @responsibility Run plain Claude Code sessions that belong to no workspace: start one in a folder, send, interrupt, answer permissions, close, and resume it later.
 * @hides A core service next to AgentService, not inside it. Hides the backend session lifecycle (start on the first message, resume by backend session id after a restart or a reopen), the plain session options (Claude Code's own tools and prompt, no drums tools), the append-only event log and its storage, the title taken from the first message, and the cost summed from the backend's usage with the same usage arithmetic tracking uses.
 * @interface Service: `create` with a folder gives a session; `list` (open and recent) and `get` (with its log); `send` text, `interrupt`, `respondPermission`, `rename`, `close` and `reopen`. It emits `session.added`, `session.updated` (status, cost, last-active, title, open) and `session.event` (one appended log entry) on the event bus.
 * @dependsOn agent-backend, event-bus, one-off-session, tracking
 * @rejected A hidden one-agent workspace per session with a 'plain' role: it reuses everything, but drags in the orchestrator, tasks, turn-checks and budget guards, and fills the workspace list. Also rejected: making AgentService's workspace optional, which puts a branch on every path that today assumes a workspace.
 * @invariant It never touches workspace services: no posts, tasks, artifacts, orchestrator, turn-checks or budget guards (r1).
 * @invariant Cost is recorded and no budget check ever blocks a session (r2).
 */
import type { OneOffSession, OneOffSessionId, PermissionDecision, SessionLogEntry, SessionLogEntryBody } from '@drums/protocol';
import { createTurns } from '../concurrency/turns.js';
import { ConflictError, InvalidError, NotFoundError } from '../errors.js';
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
        return;
      }
    }
  };

  /** Runs for the life of a backend session. If it dies, the session shows an error and the next message resumes it. */
  const consume = async (id: OneOffSessionId, state: Live) => {
    let failure: string | undefined;
    try {
      for await (const event of state.session.events) {
        if (state.abandoned) return;
        await handle(id, state, event);
      }
    } catch (error) {
      failure = message(error);
    }
    if (state.abandoned) return;
    if (live.get(id) === state) live.delete(id);
    state.session.close();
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
    const options = plainOptions(session.folder);
    const started = session.backendSessionId ? await backend.resume(session.backendSessionId, options) : await backend.start(options);
    const state: Live = { session: started, pending: new Set(), stopping: false, abandoned: false };
    live.set(session.id, state);
    void consume(session.id, state).catch(() => undefined);
    return state;
  };

  /** Stops following the backend session and ends it. A turn in progress ends as stopped. */
  const shutDown = async (id: OneOffSessionId) => {
    const state = live.get(id);
    if (!state) return;
    state.abandoned = true;
    live.delete(id);
    state.session.close();
    const current = await store.getSession(id);
    if (!current || !busy(current)) return;
    await expirePending(id, state);
    await append(id, { kind: 'turn-ended', outcome: 'stopped' });
    await update(id, (s) => ({ ...s, status: 'idle' }));
  };

  const send = (id: OneOffSessionId, text: string): Promise<OneOffSession> =>
    inTurn(id, async () => {
      const session = await required(id);
      if (busy(session)) throw new ConflictError('The session is still working: wait for it, or interrupt it first.');
      const first = session.title === UNTITLED_SESSION && session.cost.turns === 0 && !session.backendSessionId;
      await append(id, { kind: 'user', text });
      const working = await update(id, (s) => ({ ...s, status: 'working', lastActiveAt: now(), ...(first ? { title: titleFrom(text) } : {}) }));
      try {
        const state = await opened(working);
        await state.session.send(text);
        return working;
      } catch (error) {
        await append(id, { kind: 'error', message: `Could not start the session: ${message(error)}` });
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
    /** A new session in `folder`, open as a tab. With `firstMessage`, its first turn starts right away. */
    async create(folder: string, firstMessage?: string): Promise<OneOffSession> {
      if (!(await folders.isFolder(folder))) throw new InvalidError(`${folder} is not a folder.`);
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
     * and the next message resumes it by its backend session id.
     */
    async recover(): Promise<void> {
      for (const session of await store.listSessions()) {
        if (!busy(session)) continue;
        await append(session.id, { kind: 'error', message: 'drums restarted during this turn. Send a message to carry on.' });
        await update(session.id, (s) => ({ ...s, status: 'error' }));
      }
    },

    /** Ends every running backend session, for shutdown. Their state stays as it is, for `recover`. */
    closeAll(): void {
      for (const state of live.values()) {
        state.abandoned = true;
        state.session.close();
      }
      live.clear();
    },
  };
}
