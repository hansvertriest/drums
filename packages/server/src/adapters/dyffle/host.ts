/**
 * A dyffle `LiveSession` in its own process, so indexing a repo never takes the main process's CPU or memory.
 * drums starts one per worktree with `fork` and talks to it over IPC (`host-protocol.ts`). It imports only
 * dyffle and Node, and type-only imports, so Node can run it as TypeScript as well as built.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, rmSync, unwatchFile, watchFile } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { LiveSession, readDesign, type Design, type Index } from 'dyffle';
import type { HostError, HostMessage, HostRequest, StartOptions } from './host-protocol.js';

/** How often to look at the design file, in ms: as often as dyffle looks at the working tree. */
const DESIGN_POLL_MS = 1000;

export type DesignRead = { ok: true; design?: Design } | { ok: false; reason: string };

/** The design in `file`, none while there is no file, or why dyffle can't read it. */
function readDesignIn(file: string): DesignRead {
  if (!existsSync(file)) return { ok: true };
  try {
    return { ok: true, design: readDesign(file) };
  } catch (error) {
    return { ok: false, reason: messageOf(error) };
  }
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Removes the lock on dyffle's own git index of `root`, and says whether there was one. dyffle runs
 * `git add -A` into that index (`<git-dir>/dyffle-index`, per worktree) on every tick, and a `git add` cut
 * off mid-way leaves the lock behind, after which every tick fails. Only this host writes that index, so a
 * lock there before its session starts is stale. Git's own `index.lock` is never touched.
 */
export function removeStaleIndexLock(root: string): boolean {
  const index = resolve(root, execFileSync('git', ['rev-parse', '--git-path', 'dyffle-index'], { cwd: root, encoding: 'utf8' }).trim());
  const lock = `${index}.lock`;
  if (!existsSync(lock)) return false;
  rmSync(lock, { force: true });
  return true;
}

/** What the host uses of a `LiveSession`. */
export type HostSession = Pick<LiveSession, 'start' | 'stop' | 'announce' | 'unannounce' | 'subscribe' | 'tick' | 'labels' | 'index' | 'views' | 'source' | 'review' | 'saveReview'>;

/** Everything the host touches outside itself, so tests can drive it without a process or a repo. */
export interface HostDeps {
  send(message: HostMessage): void;
  /** A session, not started yet, that tells `log` what it does. */
  session(options: StartOptions, design: Design | undefined, log: (message: string) => void): HostSession;
  /** Removes a stale lock on dyffle's own index of `root`, and says whether there was one. */
  removeStaleIndexLock(root: string): boolean;
  readDesign(file: string): DesignRead;
  /** Calls `changed` whenever the file appears, changes or goes. */
  watch(file: string, changed: () => void): void;
  unwatch(file: string): void;
  log(message: string): void;
  error(message: string, error?: unknown): void;
}

/**
 * The host's whole life: one session, its messages, and stopping when drums lets go. `LiveSession` reads its
 * design only when it is made, so a change to the design file replaces the session with a new one. The
 * process, and with it drums' client and the map's subscribers, stays.
 */
export function createHost(deps: HostDeps) {
  let options: StartOptions | undefined;
  let session: HostSession | undefined;
  /** The design the running session was made with. */
  let current: Design | undefined;
  /** Why the design file isn't what the session runs: it doesn't read, or dyffle can't start with it. */
  let designError: string | undefined;
  /** The model parts of the last branch index, by that index's JSON: a new index is a new version. */
  let cached: { json: string; parts: Pick<Index, 'model' | 'design' | 'designLink'> } | undefined;
  let stopped = false;
  /** Settles when no restart is under way, and always resolves. Calls wait for it, so none lands on a session being replaced. */
  let settled: Promise<void> = Promise.resolve();
  let restartQueued = false;
  /** The last watch error reported, so one that fails every tick is reported once until something else happens. */
  let lastWatchError: string | undefined;

  /**
   * What a session logs: its failures go to drums' log, the rest of its chatter doesn't. dyffle's watch
   * loop logs a tick that throws and goes on, so this is the only place such a failure shows.
   */
  function sessionLog(message: string) {
    if (!message.startsWith('dyffle watch:') && !message.startsWith('warning:')) {
      lastWatchError = undefined;
      return;
    }
    if (message === lastWatchError) return;
    lastWatchError = message;
    deps.error(`drums: the dyffle session of ${options?.root}: ${message}`);
  }

  const live = async () => {
    await settled;
    if (!session) throw new Error('The dyffle session is not running.');
    return session;
  };

  /** A session with this design. Its first build tells subscribers every view changed, so open maps refresh. */
  async function open(design: Design | undefined) {
    const next = deps.session(options!, design, sessionLog);
    next.subscribe((event, data) => deps.send({ type: 'event', event, data }));
    try {
      await next.start();
    } catch (error) {
      await next.stop().catch(() => undefined);
      throw error;
    }
    next.announce(options!.viewerUrl);
    session = next;
    current = design;
    cached = undefined;
  }

  /**
   * Opens the first of `designs` dyffle can start with, so a session runs whatever the file holds: the new
   * design, else the one before, else none. Throws only when not even a session without a design starts.
   */
  async function openFirst(designs: ReadonlyArray<Design | undefined>): Promise<void> {
    let first: unknown;
    const tried = new Set<Design | undefined>();
    for (const [i, design] of designs.entries()) {
      if (tried.has(design)) continue;
      tried.add(design);
      try {
        await open(design);
        if (i > 0) designError = `dyffle could not start with this design: ${messageOf(first)}`;
        return;
      } catch (error) {
        first ??= error;
      }
    }
    throw first;
  }

  /** Before the first session starts. Not while one runs: a git of its own may hold the lock then. */
  function clearStaleLock(root: string) {
    try {
      if (deps.removeStaleIndexLock(root)) deps.log(`drums: removed a stale dyffle index lock in ${root}`);
    } catch (error) {
      // The session reports a root that isn't a git worktree itself.
      deps.error(`drums: could not check for a stale dyffle index lock in ${root}`, error);
    }
  }

  async function close() {
    cached = undefined;
    if (!session) return;
    const closing = session;
    session = undefined;
    closing.unannounce();
    await closing.stop();
  }

  /** The design file appeared, changed or went. One restart at a time, and changes while one waits join it. */
  function restart() {
    if (restartQueued) return;
    restartQueued = true;
    settled = settled
      .then(async () => {
        restartQueued = false;
        if (stopped || !options) return;
        const read = deps.readDesign(options.design);
        // Half written, most likely: keep the map as it is until the file reads, and say why.
        if (!read.ok) {
          designError = read.reason;
          return deps.error(`drums: keeping the previous design, dyffle can't read this one: ${read.reason}`);
        }
        designError = undefined;
        const began = Date.now();
        const previous = current;
        try {
          await close();
        } catch (error) {
          deps.error(`drums: the dyffle session of ${options.root} did not stop cleanly`, error);
        }
        try {
          await openFirst([read.design, previous, undefined]);
          deps.log(`drums: dyffle session of ${options.root} restarted for its design in ${Date.now() - began} ms`);
        } catch (error) {
          deps.error(`drums: the dyffle session of ${options.root} could not restart`, error);
        }
      })
      .catch((error: unknown) => deps.error('drums: a dyffle restart failed', error));
  }

  /** The live index's model parts and why the design isn't in them, as JSON; parsed once per index version. */
  async function model(): Promise<string | undefined> {
    const json = (await live()).index(0);
    if (json === undefined) return designError === undefined ? undefined : JSON.stringify({ designError });
    if (cached?.json !== json) {
      const { model: parts, design, designLink } = JSON.parse(json) as Index;
      cached = { json, parts: { model: parts, design, designLink } };
    }
    return JSON.stringify({ ...cached.parts, ...(designError === undefined ? {} : { designError }) });
  }

  async function handle(request: HostRequest): Promise<unknown> {
    switch (request.method) {
      case 'start': {
        options = request.args[0];
        const read = deps.readDesign(options.design);
        if (!read.ok) {
          designError = read.reason;
          deps.error(`drums: leaving out a design dyffle can't read: ${read.reason}`);
        }
        clearStaleLock(options.root);
        await openFirst([read.ok ? read.design : undefined, undefined]);
        deps.watch(options.design, restart);
        return undefined;
      }
      case 'tick':
        return (await live()).tick();
      case 'labels':
        return (await live()).labels();
      case 'index':
        return (await live()).index(...request.args);
      case 'model':
        return model();
      case 'views':
        return (await live()).views();
      case 'source':
        return (await live()).source(...request.args);
      case 'review':
        return (await live()).review(...request.args);
      case 'saveReview':
        return (await live()).saveReview(...request.args);
      case 'stop':
        await stop();
        return undefined;
    }
  }

  async function stop() {
    stopped = true;
    if (options) deps.unwatch(options.design);
    await settled;
    await close();
  }

  /** One request, answered with its result or why it failed. */
  async function receive(request: HostRequest): Promise<void> {
    await handle(request).then(
      (value) => deps.send({ type: 'result', id: request.id, ok: true, value }),
      // Only saving a review takes input dyffle may refuse; anything else that throws is a failure.
      (error: unknown) => deps.send({ type: 'result', id: request.id, ok: false, error: failure(error, request.method === 'saveReview') }),
    );
  }

  return { receive, stop };
}

/** Bad input says so plainly; dyffle's own failures are messages too. */
const failure = (error: unknown, invalid: boolean): HostError => ({ message: messageOf(error), invalid });

/** The host as its own process: its composition root. */
function serve() {
  const host = createHost({
    send: (message) => {
      if (process.connected) process.send?.(message);
    },
    session: ({ root, baseRef, baseCacheDir }, design, log) => new LiveSession({ root, baseRef, baseCacheDir, design, log }),
    removeStaleIndexLock,
    readDesign: readDesignIn,
    // Polling, not fs.watch: the file and its folder may not exist yet, and a rename replaces the file.
    watch: (file, changed) =>
      watchFile(file, { interval: DESIGN_POLL_MS, persistent: false }, (now, before) => {
        // Node also calls when the file is missing at the start: nothing changed then.
        if (now.mtimeMs !== before.mtimeMs || now.size !== before.size || now.ino !== before.ino) changed();
      }),
    unwatch: (file) => unwatchFile(file),
    log: (message) => console.log(message),
    error: (message, error) => (error === undefined ? console.error(message) : console.error(message, error)),
  });

  process.on('message', (request: HostRequest) => void host.receive(request));

  // drums went away, or let go of this session: stop cleanly, so server.json doesn't point at a dead viewer.
  process.on('disconnect', () => {
    void host.stop().finally(() => process.exit(0));
  });
}

// Serve only as the forked process, not when a test imports the host.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) serve();
