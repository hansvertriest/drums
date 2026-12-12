import type { Design } from 'dyffle';
import { describe, expect, it, vi } from 'vitest';
import type { HostMessage, HostRequest, StartOptions } from './host-protocol.js';
import { createHost, type DesignRead, type HostSession } from './host.js';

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
  const sessions: Array<{ design?: Design; stopped: boolean; json?: string }> = [];
  let read: DesignRead = { ok: true };
  let changed = () => {};
  /** Titles of designs dyffle can't start with. */
  const failing = new Set<string | undefined>();
  /** Holds the next session's start until opened. */
  let hold: Promise<void> | undefined;
  let parses = 0;

  const host = createHost({
    send: (message) => void sent.push(message),
    session: (_options, d) => {
      const state = { design: d, stopped: false, json: JSON.stringify({ model: { title: d?.title ?? 'none' }, design: d }) as string | undefined };
      sessions.push(state);
      const session: Partial<HostSession> = {
        start: async () => {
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
    readDesign: () => read,
    watch: (_file, onChange) => void (changed = onChange),
    unwatch: () => {},
    log: () => {},
    error: () => {},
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
});
