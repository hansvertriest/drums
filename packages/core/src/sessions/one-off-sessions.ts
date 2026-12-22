/**
 * @mechanic one-off-sessions
 * @responsibility Keep the records of plain Claude Code sessions that belong to no workspace, and give each one a running terminal on demand: create one in a trusted folder, attach to it, rename, close and reopen it.
 * @hides A core service next to AgentService, not inside it. Hides the folder policy (inside home, trusted once), when to start a terminal and how (a fresh Claude Code session with the id drums chose, or a resume of it when Claude Code already has its transcript; a conversation that had begun and whose transcript is gone is an error, never a silent empty start), handing the optional first message to the start, keeping the record in step with the terminal's life (running, exited, error: an exit with a failure code right after the start is an error) and with the conversation it runs (when Claude Code moves to another one on `/clear` or `/resume`, the record takes that id and keeps what the old one cost as `pastCost`), starting fresh under a new id when the user asks, and the one-time migration of sessions made by the old SDK path. It never knows how a pty, a binary or a transcript works.
 * @interface Service: `create(folder, { trust?, first? })` gives a session and starts its terminal; `list` (open and recent) and `get`; `attach(id, client)` starts or resumes the terminal if none runs, then gives the client the scrollback and the live stream; `startFresh(id)` gives it a new conversation; `rename`, `close` (kills its terminal) and `reopen`; `recover` and `closeAll` around a restart. It emits `session.added` and `session.updated` on the event bus. No send, interrupt or permission calls: the user types into the terminal.
 * @dependsOn event-bus, one-off-session, trusted-folder, terminal-host, claude-code-cli
 * @rejected Keeping the SDK-driven session with drums' own log, composer and permission UI: it can never match the real CLI. Also rejected: spawning the pty and parsing the transcript inside this service, which puts node-pty and Claude Code's undocumented file format into core.
 * @invariant It never touches workspace services: no posts, tasks, artifacts, orchestrator, turn-checks or budget guards (r1).
 * @invariant Cost is recorded and no budget check ever blocks a session (r2).
 */
import { OneOffSession, UsageTotals, type OneOffSessionId } from '@drums/protocol';
import { z } from 'zod';
import { createTurns } from '../concurrency/turns.js';
import { ConflictError, InvalidError, NotFoundError, UntrustedFolderError } from '../errors.js';
import type { EventBus } from '../events/event-bus.js';
import type { ClaudeCodeCli, TranscriptFacts, TranscriptWatch } from '../ports/claude-code-cli.js';
import type { Clock } from '../ports/clock.js';
import type { Folders } from '../ports/folders.js';
import type { Ids } from '../ports/ids.js';
import type { OneOffSessionStore } from '../ports/one-off-session-store.js';
import type { TerminalAttachment, TerminalClient, TerminalExit, TerminalHost } from '../ports/terminal-host.js';
import { emptyUsage } from '../tracking/metrics.js';

/** The title until the first message gives it one. */
export const UNTITLED_SESSION = 'New session';
const TITLE_LENGTH = 60;
/** An exit with a failure code this soon after the start means it never really ran, such as a resume that failed. */
export const QUICK_EXIT_MS = 5_000;

export interface OneOffSessionsDeps {
  store: OneOffSessionStore;
  events: EventBus;
  clock: Clock;
  ids: Ids;
  folders: Folders;
  terminals: TerminalHost;
  cli: ClaudeCodeCli;
}

export type OneOffSessions = ReturnType<typeof createOneOffSessions>;

/** The first line of the first message, cut short. */
export function titleFrom(text: string): string {
  const line = text.trim().split('\n')[0]?.trim() ?? '';
  if (!line) return UNTITLED_SESSION;
  return line.length > TITLE_LENGTH ? `${line.slice(0, TITLE_LENGTH - 1).trimEnd()}…` : line;
}

/**
 * The session as its transcript tells it, while it runs. Cost is what earlier conversations of it cost plus what
 * this one says, never less than it was. The first prompt titles a session only while it has no title (so never
 * after a rename), and activity is only kept while a terminal runs.
 */
export function withTranscript(session: OneOffSession, facts: TranscriptFacts): OneOffSession {
  const past = session.pastCost ?? emptyUsage();
  const grown = (key: keyof OneOffSession['cost'], now: number) => Math.max(session.cost[key], past[key] + now);
  const next: OneOffSession = {
    ...session,
    begun: true,
    cost: {
      costUsd: grown('costUsd', facts.costUsd ?? 0),
      inputTokens: grown('inputTokens', facts.tokens.inputTokens),
      outputTokens: grown('outputTokens', facts.tokens.outputTokens),
      cacheReadTokens: grown('cacheReadTokens', facts.tokens.cacheReadTokens),
      cacheCreationTokens: grown('cacheCreationTokens', facts.tokens.cacheCreationTokens),
      turns: grown('turns', facts.turns),
    },
  };
  if (session.title === UNTITLED_SESSION && facts.firstPrompt) next.title = titleFrom(facts.firstPrompt);
  if (facts.lastActiveAt && facts.lastActiveAt > session.lastActiveAt) next.lastActiveAt = facts.lastActiveAt;
  if (session.status === 'running' && facts.activity) next.activity = facts.activity;
  else delete next.activity;
  return next;
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Why a conversation that had begun can't be carried on: Claude Code cleaned up its transcript, or it was deleted. */
export const CONVERSATION_GONE = 'Claude Code no longer has this conversation. Start fresh to begin a new one here.';

/** A session whose folder is gone can't start or resume. */
class FolderGoneError extends Error {
  constructor(folder: string) {
    super(`The folder ${folder} no longer exists. Start a new session in another folder.`);
  }
}

/** What the SDK path stored: a backend session id once the first turn ran, a turn-based status and a log beside it. */
const LegacyOneOffSession = z.object({
  id: z.string(),
  folder: z.string(),
  backendSessionId: z.string().min(1).optional(),
  title: z.string(),
  status: z.enum(['idle', 'working', 'waiting-permission', 'error']),
  open: z.boolean(),
  cost: UsageTotals,
  createdAt: z.string(),
  lastActiveAt: z.string(),
});

/**
 * @mechanic one-off-sessions
 * A stored session as the store reads it: one the SDK path made becomes a terminal session. Its backend session id
 * is the Claude session id it resumes (the SDK wrote a normal transcript), and its conversation has begun; one
 * that never ran takes its own id, a uuid too. No terminal runs after a restart, so it is `exited`. Its old log is no longer read.
 */
export const StoredOneOffSession = z.union([
  OneOffSession,
  LegacyOneOffSession.omit({ status: true }).transform(({ backendSessionId, ...rest }): OneOffSession => ({ ...rest, claudeSessionId: backendSessionId ?? rest.id, status: 'exited', ...(backendSessionId ? { begun: true } : {}) })).pipe(OneOffSession),
]);

export function createOneOffSessions({ store, events, clock, ids, folders, terminals, cli }: OneOffSessionsDeps) {
  /** Starts, closes and the like, one at a time per session, so two attaches can't both start a terminal. */
  const inTurn = createTurns();
  /** Sessions whose terminal drums ended on purpose: their exit is no error. */
  const stopping = new Set<OneOffSessionId>();
  /** Told when the exit of a terminal drums ended has been recorded. */
  const ended = new Map<OneOffSessionId, () => void>();
  /** The transcript of each running terminal's conversation, being followed. */
  const watches = new Map<OneOffSessionId, TranscriptWatch>();
  /** Shutting down: exits mean nothing any more, and `recover` sorts out the records. */
  let closing = false;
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

  const failed = (id: OneOffSessionId, reason: string) =>
    update(id, (s) => {
      const next: OneOffSession = { ...s, status: 'error', error: reason };
      delete next.activity;
      return next;
    });

  /**
   * What the transcript of conversation `of` says, into the record. The terminal ran conversation `from` until now:
   * if the record is still on `from` and `of` differs, Claude Code moved on (`/clear`, an in-terminal `/resume`), so
   * the record moves to `of`, and what it cost so far stays counted. Facts of any other conversation are stale, and
   * dropped. Only told when something changed; a failed write rejects, so the facts are told again.
   */
  const learned = async (id: OneOffSessionId, from: string, of: string, facts: TranscriptFacts) => {
    let changed = false;
    const next = await store.updateSession(id, (s) => {
      let base = s;
      if (s.claudeSessionId !== of) {
        if (s.claudeSessionId !== from) return s;
        base = { ...s, claudeSessionId: of, pastCost: s.cost };
      }
      const after = withTranscript(base, facts);
      changed = JSON.stringify(after) !== JSON.stringify(s);
      return after;
    });
    if (changed) events.emit({ type: 'session.updated', session: next });
  };

  /** Follows the transcript of the conversation the terminal runs, and with its `pid` whichever it moves to. */
  const follow = (session: OneOffSession, pid: number | undefined) => {
    void watches.get(session.id)?.stop();
    const { id } = session;
    let current = session.claudeSessionId;
    const told = async (facts: TranscriptFacts, of: string) => {
      await learned(id, current, of, facts);
      current = of;
    };
    watches.set(id, cli.watch(current, session.folder, told, pid));
  };

  /** Stops following, after one last look. */
  const unfollow = async (id: OneOffSessionId) => {
    const watch = watches.get(id);
    watches.delete(id);
    await watch?.stop().catch(() => undefined);
  };

  const exited = async (id: OneOffSessionId, startedAt: number, exit: TerminalExit) => {
    if (closing) return;
    await unfollow(id);
    const meant = stopping.delete(id);
    const quick = clock.now().getTime() - startedAt < QUICK_EXIT_MS;
    if ('error' in exit) await failed(id, exit.error);
    else if (!meant && quick && exit.code !== 0) await failed(id, `Claude Code exited right away (code ${exit.code}). Its message is in the terminal.`);
    else
      await update(id, (s) => {
        const next: OneOffSession = { ...s, status: 'exited', lastActiveAt: now() };
        delete next.error;
        delete next.activity;
        return next;
      });
  };

  /** Runs its terminal unless one runs: resumed when Claude Code has the conversation, else begun, with `first` if given. */
  const start = async (session: OneOffSession, first?: string): Promise<OneOffSession> => {
    if (terminals.running(session.id)) return session;
    try {
      if (!(await folders.isFolder(session.folder))) throw new FolderGoneError(session.folder);
      const resume = await cli.hasTranscript(session.claudeSessionId, session.folder);
      if (!resume && session.begun) return await failed(session.id, CONVERSATION_GONE);
      const spec = cli.spawnSpec({ claudeSessionId: session.claudeSessionId, folder: session.folder, resume, ...(first !== undefined ? { first } : {}) });
      const startedAt = clock.now().getTime();
      stopping.delete(session.id);
      terminals.ensure(session.id, spec, (exit) => {
        void exited(session.id, startedAt, exit)
          .catch(() => undefined)
          .finally(() => {
            ended.get(session.id)?.();
            ended.delete(session.id);
          });
      });
    } catch (error) {
      return failed(session.id, error instanceof FolderGoneError ? error.message : `Could not start Claude Code: ${message(error)}`);
    }
    const running = await update(session.id, (s) => {
      const next: OneOffSession = { ...s, status: 'running', lastActiveAt: now() };
      delete next.error;
      return next;
    });
    // Only once the record says running: what the first look tells (a resumed transcript) keeps its activity.
    if (terminals.running(session.id)) follow(running, terminals.pid(session.id));
    return running;
  };

  /** Ends its terminal, if one runs, and settles once its exit is in the record. The exit counts as meant. */
  const stop = (id: OneOffSessionId): Promise<void> => {
    if (!terminals.running(id)) return Promise.resolve();
    stopping.add(id);
    const done = new Promise<void>((resolve) => ended.set(id, resolve));
    terminals.kill(id);
    return done;
  };

  const setOpen = (id: OneOffSessionId, open: boolean) =>
    inTurn(id, async () => {
      await required(id);
      // Closing ends the terminal, and waits for its exit, so the answer says `exited`; the next attach after a reopen resumes it.
      if (!open) await stop(id);
      return update(id, (s) => ({ ...s, open }));
    });

  const rename = async (id: OneOffSessionId, title: string) => {
    await required(id);
    const trimmed = title.trim();
    if (!trimmed) throw new InvalidError('A title cannot be empty.');
    return update(id, (s) => ({ ...s, title: trimmed }));
  };

  /** Shown to a client when there is no terminal to attach it to. */
  const detached: TerminalAttachment = { input: () => undefined, resize: () => undefined, detach: () => undefined };

  return {
    /**
     * A new session in `path`, open as a tab, with its terminal started: with `first`, Claude Code takes that
     * as the first message. The folder must lie inside the user's home, and be trusted: `trust` records that the user confirmed it.
     */
    async create(path: string, { trust = false, first }: { trust?: boolean; first?: string } = {}): Promise<OneOffSession> {
      const folder = await folders.realPath(path);
      if (!folder) throw new InvalidError(`${path} is not a folder.`);
      if (!(await folders.inHome(folder))) throw new InvalidError(`${folder} is outside your home folder: sessions only work inside it.`);
      if (!(await folders.trusted(folder))) {
        if (!trust) throw new UntrustedFolderError(`Trust ${folder}? Its .claude settings and hooks will apply.`);
        await folders.trust(folder);
      }
      const at = now();
      const session: OneOffSession = {
        id: ids.next(),
        folder,
        claudeSessionId: ids.next(),
        title: first ? titleFrom(first) : UNTITLED_SESSION,
        status: 'exited',
        open: true,
        cost: emptyUsage(),
        createdAt: at,
        lastActiveAt: at,
      };
      await store.createSession(session);
      events.emit({ type: 'session.added', session });
      return inTurn(session.id, () => start(session, first));
    },

    /** Open and closed ones, most recently active first. */
    async list(): Promise<OneOffSession[]> {
      return (await store.listSessions()).sort((a, b) => b.lastActiveAt.localeCompare(a.lastActiveAt));
    },

    get: required,

    /**
     * Attaches `client` to the session's terminal, starting it first (a resume if Claude Code has the conversation)
     * unless one runs. The client gets the scrollback, `ready` and then the live output. If nothing could start,
     * it gets an `exit` with the reason, and the attachment does nothing.
     */
    attach: (id: OneOffSessionId, client: TerminalClient): Promise<TerminalAttachment> =>
      inTurn(id, async () => {
        let session = await required(id);
        if (!session.open) throw new ConflictError('The session is closed: reopen it first.');
        session = await start(session);
        if (!terminals.running(id)) {
          client.send({ type: 'exit', error: session.error ?? 'Claude Code is not running.' });
          return detached;
        }
        return terminals.attach(id, client);
      }),

    /** A new conversation in the same folder, under a new Claude session id: for when the old one can't be resumed. Its terminal starts on the next attach. */
    startFresh: (id: OneOffSessionId): Promise<OneOffSession> =>
      inTurn(id, async () => {
        await required(id);
        if (terminals.running(id)) throw new ConflictError('Claude Code is still running in this session: exit it first.');
        return update(id, (s) => {
          // What the old conversation cost stays counted.
          const next: OneOffSession = { ...s, claudeSessionId: ids.next(), status: 'exited', pastCost: s.cost };
          delete next.begun;
          delete next.error;
          delete next.activity;
          return next;
        });
      }),

    rename,
    /** Kept, so it can be reopened: `open` changes, and its terminal ends. */
    close: (id: OneOffSessionId) => setOpen(id, false),
    reopen: (id: OneOffSessionId) => setOpen(id, true),

    /** What `PATCH` changes: the title, whether it is open, or both. */
    async update(id: OneOffSessionId, change: { title?: string | undefined; open?: boolean | undefined }): Promise<OneOffSession> {
      let session = await required(id);
      if (change.title !== undefined) session = await rename(id, change.title);
      if (change.open !== undefined && change.open !== session.open) session = await setOpen(id, change.open);
      return session;
    },

    /** After a restart no terminal runs: a session that was running has exited, and the next attach resumes it. */
    async recover(): Promise<void> {
      for (const session of await store.listSessions()) {
        if (session.status !== 'running' && session.activity === undefined) continue;
        await update(session.id, (s) => {
          const next: OneOffSession = { ...s, status: s.status === 'running' ? 'exited' : s.status };
          delete next.activity;
          return next;
        });
      }
    },

    /** Ends every terminal, for shutdown. Records stay as they are, for `recover`. */
    async closeAll(): Promise<void> {
      closing = true;
      await terminals.killAll();
      await Promise.all([...watches.keys()].map(unfollow));
    },
  };
}
