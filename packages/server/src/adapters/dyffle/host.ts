/**
 * A dyffle `LiveSession` in its own process, so indexing a repo never takes the main process's CPU or memory.
 * drums starts one per worktree with `fork` and talks to it over IPC (`host-protocol.ts`). It imports only
 * dyffle and Node, and type-only imports, so Node can run it as TypeScript as well as built.
 */
import { existsSync, unwatchFile, watchFile } from 'node:fs';
import { LiveSession, readDesign, type Design, type Index } from 'dyffle';
import type { HostError, HostMessage, HostRequest, StartOptions } from './host-protocol.js';

/** How often to look at the design file, in ms: as often as dyffle looks at the working tree. */
const DESIGN_POLL_MS = 1000;

type DesignRead = { ok: true; design?: Design } | { ok: false; reason: string };

/** The design in `file`, none while there is no file, or why dyffle can't read it. */
function readDesignIn(file: string): DesignRead {
  if (!existsSync(file)) return { ok: true };
  try {
    return { ok: true, design: readDesign(file) };
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * The host's whole life: one session, its messages, and stopping when drums lets go. Its own composition root.
 * `LiveSession` reads its design only when it is made, so a change to the design file replaces the session
 * with a new one. The process, and with it drums' client and the map's subscribers, stays.
 */
function serve() {
  let options: StartOptions | undefined;
  let session: LiveSession | undefined;
  let stopped = false;
  /** Settles when no restart is under way. Calls wait for it, so none lands on a session being replaced. */
  let settled: Promise<void> = Promise.resolve();
  let restartQueued = false;

  const send = (message: HostMessage) => {
    if (process.connected) process.send?.(message);
  };

  /** Bad input says so plainly; dyffle's own failures are messages too. */
  const failure = (error: unknown, invalid: boolean): HostError => ({ message: error instanceof Error ? error.message : String(error), invalid });

  const live = async () => {
    await settled;
    if (!session) throw new Error('The dyffle session is not running.');
    return session;
  };

  /** A session with this design. Its first build tells subscribers every view changed, so open maps refresh. */
  async function open(design: Design | undefined) {
    const { root, baseRef, baseCacheDir, viewerUrl } = options!;
    const next = new LiveSession({ root, baseRef, baseCacheDir, design });
    next.subscribe((event, data) => send({ type: 'event', event, data }));
    await next.start();
    next.announce(viewerUrl);
    session = next;
  }

  async function close() {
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
    settled = settled.then(async () => {
      restartQueued = false;
      if (stopped || !options) return;
      const read = readDesignIn(options.design);
      // Half written, most likely: keep the map as it is until the file reads.
      if (!read.ok) return console.error(`drums: keeping the previous design, dyffle can't read this one: ${read.reason}`);
      const began = Date.now();
      await close();
      try {
        await open(read.design);
        console.log(`drums: dyffle session of ${options.root} restarted for its design in ${Date.now() - began} ms`);
      } catch (error) {
        console.error(`drums: the dyffle session of ${options.root} could not restart`, error);
      }
    });
  }

  async function handle(request: HostRequest): Promise<unknown> {
    switch (request.method) {
      case 'start': {
        options = request.args[0];
        const read = readDesignIn(options.design);
        if (!read.ok) console.error(`drums: leaving out a design dyffle can't read: ${read.reason}`);
        await open(read.ok ? read.design : undefined);
        // Polling, not fs.watch: the file and its folder may not exist yet, and a rename replaces the file.
        watchFile(options.design, { interval: DESIGN_POLL_MS, persistent: false }, (now, before) => {
          // Node also calls when the file is missing at the start: nothing changed then.
          if (now.mtimeMs !== before.mtimeMs || now.size !== before.size || now.ino !== before.ino) restart();
        });
        return undefined;
      }
      case 'tick':
        return (await live()).tick();
      case 'labels':
        return (await live()).labels();
      case 'index':
        return (await live()).index(...request.args);
      case 'model': {
        const json = (await live()).index(0);
        if (json === undefined) return undefined;
        const { model, design, designLink } = JSON.parse(json) as Index;
        return JSON.stringify({ model, design, designLink });
      }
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
    if (options) unwatchFile(options.design);
    await settled;
    await close();
  }

  process.on('message', (request: HostRequest) => {
    handle(request).then(
      (value) => send({ type: 'result', id: request.id, ok: true, value }),
      // Only saving a review takes input dyffle may refuse; anything else that throws is a failure.
      (error: unknown) => send({ type: 'result', id: request.id, ok: false, error: failure(error, request.method === 'saveReview') }),
    );
  });

  // drums went away, or let go of this session: stop cleanly, so server.json doesn't point at a dead viewer.
  process.on('disconnect', () => {
    void stop().finally(() => process.exit(0));
  });
}

serve();
