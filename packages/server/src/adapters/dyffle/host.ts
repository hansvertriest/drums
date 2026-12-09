/**
 * A dyffle `LiveSession` in its own process, so indexing a repo never takes the main process's CPU or memory.
 * drums starts one per worktree with `fork` and talks to it over IPC (`host-protocol.ts`). It imports only
 * dyffle and Node, and type-only imports, so Node can run it as TypeScript as well as built.
 */
import { existsSync } from 'node:fs';
import { LiveSession, readDesign, type Design } from 'dyffle';
import type { HostError, HostMessage, HostRequest } from './host-protocol.js';

/**
 * The design in `file`, or none while there is no file. A design dyffle can't read is left out, with the
 * reason in the log: the map still shows the code.
 */
function designIn(file: string): Design | undefined {
  if (!existsSync(file)) return undefined;
  try {
    return readDesign(file);
  } catch (error) {
    console.error(`drums: leaving out a design dyffle can't read: ${error instanceof Error ? error.message : String(error)}`);
    return undefined;
  }
}

/** The host's whole life: one session, its messages, and stopping when drums lets go. Its own composition root. */
function serve() {
  let session: LiveSession | undefined;
  const send = (message: HostMessage) => {
    if (process.connected) process.send?.(message);
  };

  /** Bad input says so plainly; dyffle's own failures are messages too. */
  const failure = (error: unknown, invalid: boolean): HostError => ({ message: error instanceof Error ? error.message : String(error), invalid });

  const live = () => {
    if (!session) throw new Error('The dyffle session has not started.');
    return session;
  };

  async function handle(request: HostRequest): Promise<unknown> {
    switch (request.method) {
      case 'start': {
        const [{ root, baseRef, baseCacheDir, viewerUrl, design }] = request.args;
        session = new LiveSession({ root, baseRef, baseCacheDir, design: designIn(design) });
        session.subscribe((event, data) => send({ type: 'event', event, data }));
        await session.start();
        session.announce(viewerUrl);
        return undefined;
      }
      case 'tick':
        return live().tick();
      case 'labels':
        return live().labels();
      case 'index':
        return live().index(...request.args);
      case 'views':
        return live().views();
      case 'source':
        return live().source(...request.args);
      case 'review':
        return live().review(...request.args);
      case 'saveReview':
        return live().saveReview(...request.args);
      case 'stop':
        await stop();
        return undefined;
    }
  }

  async function stop() {
    if (!session) return;
    const stopping = session;
    session = undefined;
    stopping.unannounce();
    await stopping.stop();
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
