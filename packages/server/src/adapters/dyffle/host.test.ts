import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Design } from 'dyffle';
import { describe, expect, it, vi } from 'vitest';
import type { HostMessage, HostRequest, StartOptions } from './host-protocol.js';
import { createHost, removeStaleIndexLock, type DesignRead, type HostSession } from './host.js';

const OPTIONS: StartOptions = { root: '/repo', baseRef: 'main', baseCacheDir: '/cache', viewerUrl: 'http://x/', design: '/designs/repo.dyffle.design.json' };
const design = (title: string) => ({ modelVersion: 1, source: 'design', title, mechanisms: [], entities: [] }) as unknown as Design;

/** A promise to settle by hand. */
function gate() {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => (open = resolve));
  return { promise, open };
}

/** A host with fake sessions: each records its design, and `index(0)` gives the JSON set for it. */
function setup() {
  const sent: HostMessage[] = [];
  const sessions: Array<{ design?: Design; stopped: boolean; json?: string; log: (message: string) => void }> = [];
  /** Roots with a stale lock on dyffle's index, and what happened in order. */
  const locks = new Set<string>();
  const events: string[] = [];
  const errors: string[] = [];
  let read: DesignRead = { ok: true };
  let changed = () => {};
  /** Titles of designs dyffle can't start with. */
  const failing = new Set<string | undefined>();
  /** Holds the next session's start until opened. */
  let hold: Promise<void> | undefined;
  let parses = 0;

  const host = createHost({
    send: (message) => void sent.push(message),
    session: (_options, d, log) => {
      const state = { design: d, stopped: false, json: JSON.stringify({ model: { title: d?.title ?? 'none' }, design: d }) as string | undefined, log };
      sessions.push(state);
      const session: Partial<HostSession> = {
        start: async () => {
          events.push(locks.size ? 'start with a lock' : 'start');
          const waiting = hold;
          hold = undefined;
          if (waiting) await waiting;
          if (failing.has(d?.title)) throw new Error(`cannot start ${d?.title ?? 'without a design'}`);
        },
        stop: async () => void (state.stopped = true),
        announce: () => {},
        unannounce: () => {},
        subscribe: () => () => {},
        labels: () => [d?.title ?? 'none'],
        index: () => {
          if (state.json === undefined) return undefined;
          parses++;
          return state.json;
        },
      };
      return session as HostSession;
    },
    removeStaleIndexLock: (root) => {
      events.push(`clear ${root}`);
      return locks.delete(root);
    },
    readDesign: () => read,
    watch: (_file, onChange) => void (changed = onChange),
    unwatch: () => {},
    log: () => {},
    error: (message) => void errors.push(message),
  });

  let id = 0;
  const call = async (method: HostRequest['method'], ...args: unknown[]) => {
    const request = { id: ++id, method, args } as HostRequest;
    await host.receive(request);
    const result = sent.find((message) => message.type === 'result' && message.id === request.id);
    if (!result || result.type !== 'result') throw new Error('no result');
    if (!result.ok) throw new Error(result.error.message);
    return result.value;
  };
  const model = async () => JSON.parse((await call('model')) as string) as { model?: { title: string }; designError?: string };

  return {
    host,
    call,
    model,
    sessions,
    failing,
    locks,
    events,
    errors,
    get parses() {
      return parses;
    },
    setRead: (value: DesignRead) => void (read = value),
    hold: (promise: Promise<void>) => void (hold = promise),
    change: () => changed(),
  };
}

describe('the dyffle host', () => {
  it('answers a call that arrives during a restart from the new session', async () => {
    const h = setup();
    await h.call('start', OPTIONS);
    const started = gate();
    h.hold(started.promise);
    h.setRead({ ok: true, design: design('next') });
    h.change();
    const labels = h.call('labels');
    started.open();
    expect(await labels).toEqual(['next']);
    expect(h.sessions[0]!.stopped).toBe(true);
  });

  it('stops after a restart under way, and starts no session after it', async () => {
    const h = setup();
    await h.call('start', OPTIONS);
    const started = gate();
    h.hold(started.promise);
    h.setRead({ ok: true, design: design('next') });
    h.change();
    // The restart is opening its session when the stop comes.
    await vi.waitFor(() => expect(h.sessions).toHaveLength(2));
    const stopping = h.host.stop();
    h.change();
    started.open();
    await stopping;
    expect(h.sessions.map(({ stopped }) => stopped)).toEqual([true, true]);
    await expect(h.call('labels')).rejects.toThrow('not running');
  });

  it('falls back to the previous design, then to none, when a restart fails', async () => {
    const h = setup();
    h.setRead({ ok: true, design: design('first') });
    await h.call('start', OPTIONS);
    h.failing.add('broken');
    h.setRead({ ok: true, design: design('broken') });
    h.change();
    expect(await h.call('labels')).toEqual(['first']);
    expect((await h.model()).designError).toContain('cannot start broken');

    h.failing.add('first');
    h.setRead({ ok: true, design: design('broken') });
    h.change();
    // `first` fails now too: the session runs without a design.
    expect(await h.call('labels')).toEqual(['none']);
  });

  it('keeps serving after one restart fails outright', async () => {
    const h = setup();
    await h.call('start', OPTIONS);
    h.failing.add('broken');
    h.failing.add(undefined);
    h.setRead({ ok: true, design: design('broken') });
    h.change();
    await expect(h.call('labels')).rejects.toThrow('not running');
    h.failing.clear();
    h.setRead({ ok: true, design: design('good') });
    h.change();
    expect(await h.call('labels')).toEqual(['good']);
  });

  it('reports a design that does not read, keeping the session it has', async () => {
    const h = setup();
    h.setRead({ ok: true, design: design('first') });
    await h.call('start', OPTIONS);
    h.setRead({ ok: false, reason: 'Unexpected end of JSON input' });
    h.change();
    expect(await h.model()).toMatchObject({ model: { title: 'first' }, designError: 'Unexpected end of JSON input' });
    expect(h.sessions).toHaveLength(1);
    h.setRead({ ok: true, design: design('second') });
    h.change();
    expect((await h.model()).designError).toBeUndefined();
  });

  it('reports a design that does not read at the start', async () => {
    const h = setup();
    h.setRead({ ok: false, reason: 'bad' });
    await h.call('start', OPTIONS);
    expect(await h.model()).toMatchObject({ model: { title: 'none' }, designError: 'bad' });
  });

  it('parses the model once per index version, and again after a restart', async () => {
    const h = setup();
    await h.call('start', OPTIONS);
    const first = await h.model();
    expect(await h.model()).toEqual(first);
    // A new index version: a new JSON string.
    h.sessions[0]!.json = JSON.stringify({ model: { title: 'rebuilt' } });
    expect((await h.model()).model).toEqual({ title: 'rebuilt' });
    h.setRead({ ok: true, design: design('next') });
    h.change();
    expect((await h.model()).model).toEqual({ title: 'next' });
  });

  it('clears a stale lock on dyffle\'s index before its first session starts', async () => {
    const h = setup();
    h.locks.add('/repo');
    await h.call('start', OPTIONS);
    expect(h.events).toEqual(['clear /repo', 'start']);
    expect(await h.call('labels')).toEqual(['none']);
    // A restart doesn't clear it: the running session's git may hold it.
    h.setRead({ ok: true, design: design('next') });
    h.change();
    await h.call('labels');
    expect(h.events.filter((event) => event.startsWith('clear'))).toHaveLength(1);
  });

  it('reports a watch error once while it repeats, and again after the session recovers', async () => {
    const h = setup();
    await h.call('start', OPTIONS);
    const { log } = h.sessions[0]!;
    const failure = 'dyffle watch: Unable to create \'/repo/.git/dyffle-index.lock\': File exists.';
    log(failure);
    log(failure);
    log('Indexing main at 1234567');
    expect(h.errors).toEqual([`drums: the dyffle session of /repo: ${failure}`]);
    log('Branch dyffle updated: 1 files changed, 0 uncommitted (5 ms)');
    log(failure);
    expect(h.errors).toHaveLength(2);
  });
});

describe('removeStaleIndexLock', () => {
  const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' });

  it('removes the lock on dyffle\'s index of a worktree, and leaves git\'s own lock alone', () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'drums-lock-')));
    try {
      const main = join(dir, 'main');
      git(dir, 'init', '-q', '-b', 'main', main);
      git(main, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'init');
      const tree = join(dir, 'tree');
      git(main, 'worktree', 'add', '-q', '-b', 'side', tree);

      const own = join(main, '.git', 'worktrees', 'tree');
      writeFileSync(join(own, 'dyffle-index.lock'), '');
      writeFileSync(join(own, 'index.lock'), '');
      writeFileSync(join(main, '.git', 'dyffle-index.lock'), '');

      expect(removeStaleIndexLock(tree)).toBe(true);
      expect(existsSync(join(own, 'dyffle-index.lock'))).toBe(false);
      expect(existsSync(join(own, 'index.lock'))).toBe(true);
      // The main checkout's lock is its own session's.
      expect(existsSync(join(main, '.git', 'dyffle-index.lock'))).toBe(true);
      expect(removeStaleIndexLock(tree)).toBe(false);

      expect(removeStaleIndexLock(main)).toBe(true);
      expect(existsSync(join(main, '.git', 'dyffle-index.lock'))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
