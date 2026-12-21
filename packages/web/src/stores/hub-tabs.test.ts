import type { OneOffSession, SessionLogEntry } from '@drums/protocol';
import { flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mergeLog, parseHash, sessionHash, useHubTabs, workspaceHash } from './hub-tabs';

const at = (minute: number) => `2026-01-01T10:${String(minute).padStart(2, '0')}:00.000Z`;
const cost = { costUsd: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, turns: 0 };
const session = (id: string, minute: number, rest: Partial<OneOffSession> = {}): OneOffSession => ({
  id,
  folder: `/code/${id}`,
  title: `Session ${id}`,
  status: 'idle',
  open: true,
  cost,
  createdAt: at(minute),
  lastActiveAt: at(minute),
  ...rest,
});

describe('the hash', () => {
  it.each([
    ['', { kind: 'mission-control' }],
    ['#/', { kind: 'mission-control' }],
    ['#/w/w1', { kind: 'mission-control', workspace: 'w1' }],
    ['#/w/w1/a/a2', { kind: 'mission-control', workspace: 'w1', artifact: 'a2' }],
    ['#/s/s1', { kind: 'session', session: 's1' }],
    ['#/settings/roles', { kind: 'settings' }],
    ['#/settings/strategies', { kind: 'settings' }],
    ['#/nonsense', { kind: 'mission-control' }],
  ])('reads %j', (hash, route) => {
    expect(parseHash(hash)).toEqual(route);
  });

  it('writes what it reads', () => {
    expect(parseHash(sessionHash('s 1'))).toEqual({ kind: 'session', session: 's 1' });
    expect(parseHash(workspaceHash('w1', 'a2'))).toEqual({ kind: 'mission-control', workspace: 'w1', artifact: 'a2' });
  });
});

describe('a session log', () => {
  const entry = (seq: number): SessionLogEntry => ({ seq, at: at(seq), kind: 'assistant', text: `#${seq}` });
  it('keeps each entry once, in order, whether it came by reload or live', () => {
    expect(mergeLog([entry(1), entry(2)], [entry(3), entry(2)]).map((e) => e.seq)).toEqual([1, 2, 3]);
  });
});

describe('the tabs', () => {
  let list: OneOffSession[];
  const fetchMock = vi.fn();
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

  beforeEach(() => {
    setActivePinia(createPinia());
    window.location.hash = '';
    list = [session('b', 2, { lastActiveAt: at(9) }), session('a', 1), session('c', 3, { open: false, folder: '/code/old' })];
    fetchMock.mockReset();
    fetchMock.mockImplementation(async (path: string, init?: RequestInit) => {
      if (path === '/api/sessions' && init?.method === 'POST') return json(session('n', 10, { folder: JSON.parse(init.body as string).folder }), 201);
      if (path === '/api/sessions') return json(list);
      if (path === '/api/folders') return json(['/code/repo', '/code/a']);
      const patch = /^\/api\/sessions\/([^/]+)$/.exec(path);
      if (patch && init?.method === 'PATCH') {
        const found = list.find((s) => s.id === patch[1])!;
        return json({ ...found, ...JSON.parse(init.body as string) });
      }
      if (patch) return json({ session: list.find((s) => s.id === patch[1]), log: [] });
      return json({ error: 'no' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    useHubTabs().stop();
    vi.unstubAllGlobals();
  });

  const started = async () => {
    const hub = useHubTabs();
    hub.start();
    await flushPromises();
    return hub;
  };
  const hashChange = async (hash: string) => {
    window.location.hash = hash;
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    await flushPromises();
  };

  it('are Mission Control, then the open sessions in the order they were made', async () => {
    const hub = await started();
    expect(hub.tabs.map((tab) => tab.id)).toEqual(['mission-control', 'a', 'b']);
    expect(hub.active).toBe('mission-control');
    expect(hub.recent.map((s) => s.id)).toEqual(['c']);
  });

  it('preselect the newest session’s folder, and offer recent folders before the repos, each once', async () => {
    const hub = await started();
    expect(hub.lastFolder).toBe('/code/old');
    expect(hub.folders).toEqual(['/code/b', '/code/old', '/code/a', '/code/repo']);
  });

  it('follow the hash to a session tab and back to where Mission Control was', async () => {
    const hub = await started();
    await hashChange('#/w/w1');
    await hashChange('#/s/a');
    expect(hub.active).toBe('a');
    expect(hub.activeSession?.id).toBe('a');
    hub.switchTo('mission-control');
    await hashChange(window.location.hash);
    expect(window.location.hash).toBe('#/w/w1');
    expect(hub.active).toBe('mission-control');
  });

  it('lead an unknown session back to Mission Control, and reopen a closed one named in the hash', async () => {
    const hub = await started();
    await hashChange('#/s/nope');
    expect(window.location.hash).toBe('#/');
    await hashChange('#/s/c');
    expect(fetchMock).toHaveBeenCalledWith('/api/sessions/c', expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ open: true }) }));
    expect(hub.tabs.map((tab) => tab.id)).toContain('c');
  });

  it('open a new session in its own tab', async () => {
    const hub = await started();
    await hub.openNew('/code/new', 'Hello');
    expect(JSON.parse(fetchMock.mock.calls.find(([, init]) => init?.method === 'POST')![1].body)).toEqual({ folder: '/code/new', message: 'Hello' });
    expect(window.location.hash).toBe('#/s/n');
    expect(hub.tabs.at(-1)?.id).toBe('n');
  });

  it('close a tab by keeping its session, hand over to the tab on its right, and reopen it from Recent', async () => {
    const hub = await started();
    await hashChange('#/s/a');
    await hub.close('a');
    await hashChange(window.location.hash);
    expect(fetchMock).toHaveBeenCalledWith('/api/sessions/a', expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ open: false }) }));
    expect(hub.tabs.map((tab) => tab.id)).toEqual(['mission-control', 'b']);
    expect(hub.active).toBe('b');
    expect(hub.recent.map((s) => s.id)).toContain('a');
    await hub.reopen('a');
    await hashChange(window.location.hash);
    expect(hub.tabs.map((tab) => tab.id)).toEqual(['mission-control', 'a', 'b']);
    expect(hub.active).toBe('a');
  });

  it('take session changes and log entries from the hub stream', async () => {
    const hub = await started();
    await hub.loadLog('a');
    hub.onEvent({ type: 'session.updated', session: session('a', 1, { status: 'working', title: 'Renamed' }) });
    hub.onEvent({ type: 'session.event', session: 'a', entry: { seq: 1, at: at(1), kind: 'user', text: 'hi' } });
    hub.onEvent({ type: 'session.event', session: 'a', entry: { seq: 1, at: at(1), kind: 'user', text: 'hi' } });
    hub.onEvent({ type: 'session.added', session: session('z', 20) });
    expect(hub.tabs.find((tab) => tab.id === 'a')).toMatchObject({ session: { status: 'working', title: 'Renamed' } });
    expect(hub.logs.a).toHaveLength(1);
    expect(hub.tabs.at(-1)?.id).toBe('z');
  });

  it('keep an entry that arrives while the log is loading, though the GET was read before it', async () => {
    const hub = await started();
    let answer: (response: Response) => void = () => undefined;
    fetchMock.mockImplementationOnce(() => new Promise<Response>((resolve) => (answer = resolve)));
    const loading = hub.loadLog('a');
    hub.onEvent({ type: 'session.event', session: 'a', entry: { seq: 2, at: at(2), kind: 'assistant', text: 'live' } });
    answer(json({ session: session('a', 1), log: [{ seq: 1, at: at(1), kind: 'user', text: 'hi' }] }));
    await loading;
    expect(hub.logs.a?.map((e) => e.seq)).toEqual([1, 2]);
  });
});
