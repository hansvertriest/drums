import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEventBus, createOneOffSessions, type AgentBackend, type AgentEvent, type AgentSessionOptions, type Services } from '@drums/core';
import { OneOffSession, SessionDetail, SessionList, type HubEvent } from '@drums/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFsSessionStore } from '../../adapters/fs-store/sessions.js';
import { createFsFolders } from '../../adapters/system/folders.js';
import { onError } from '../errors.js';
import { toHubEvent } from '../hub-stream.js';
import type { HttpDeps } from '../route-group.js';
import { folderRoutes } from './folders.js';
import { sessionRoutes } from './sessions.js';

/** A backend the test drives: it records what each session got and lets the test emit its events. */
function fakeBackend() {
  const sessions: Array<{ options: AgentSessionOptions; resumedFrom?: string; received: string[]; emit(e: AgentEvent): void; answers: string[] }> = [];
  const open = (options: AgentSessionOptions, resumedFrom?: string) => {
    const queue: AgentEvent[] = [];
    let wake = () => {};
    let ended = false;
    const record = { options, ...(resumedFrom ? { resumedFrom } : {}), received: [] as string[], answers: [] as string[], emit: (e: AgentEvent) => (queue.push(e), wake()) };
    sessions.push(record);
    return {
      events: (async function* () {
        for (;;) {
          const next = queue.shift();
          if (next) yield next;
          else if (ended) return;
          else await new Promise<void>((resolve) => (wake = resolve));
        }
      })(),
      send: async (text: string) => void record.received.push(text),
      interrupt: async () => undefined,
      respondPermission: async (id: string) => (record.answers.push(id), true),
      close: () => ((ended = true), wake()),
    };
  };
  const backend: AgentBackend = { start: async (o) => open(o), resume: async (id, o) => open(o, id) };
  return { backend, sessions };
}

let root: string;
/** Stands in for the user's home: sessions only work inside it. */
let home: string;
let folder: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'drums-sessions-'));
  home = realpathSync(mkdtempSync(join(tmpdir(), 'drums-home-')));
  folder = join(home, 'project');
  mkdirSync(folder);
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(home, { recursive: true, force: true });
});

let booted = 0;
/** One server run: the same files under `root`, a fresh backend and bus. */
function boot() {
  const { backend, sessions: backendSessions } = fakeBackend();
  const events = createEventBus();
  const hub: HubEvent[] = [];
  events.onAny((event) => {
    const out = toHubEvent(event);
    if (out) hub.push(out);
  });
  let n = 0;
  const sessions = createOneOffSessions({
    store: createFsSessionStore(root),
    backend,
    events,
    clock: { now: () => new Date(Date.UTC(2026, 0, 1, 0, 0, n)), after: () => () => {} },
    ids: { next: () => `s${++booted}x${++n}` },
    folders: createFsFolders({ home, trustFile: join(root, 'trusted-folders.json'), trusted: [folder] }),
  });
  const app = sessionRoutes.create({ services: { sessions } as unknown as Services } as HttpDeps);
  app.onError(onError);
  const json = (method: string, path: string, body?: unknown) =>
    app.request(path, { method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  /** Waits until the session's log on disk holds `count` entries: the service writes them as it follows the backend. */
  const logged = (id: string, count: number) => vi.waitFor(async () => expect((await sessions.get(id)).log).toHaveLength(count));
  return { sessions, backendSessions, hub, json, logged };
}

describe('one-off session routes', () => {
  it('create, list, get, send, rename, close, with the hub events and the log on disk', async () => {
    const run = boot();
    const created = await run.json('POST', '/', { folder, message: 'Hello there' });
    expect(created.status).toBe(201);
    const session = OneOffSession.parse(await created.json());
    expect(session).toMatchObject({ folder, title: 'Hello there', status: 'working', open: true });
    expect(run.backendSessions[0]!.options).toMatchObject({ cwd: folder, plain: true });

    run.backendSessions[0]!.emit({ type: 'session', sessionId: 'b1' });
    run.backendSessions[0]!.emit({ type: 'text', text: 'Hi.' });
    run.backendSessions[0]!.emit({ type: 'turn.ended', outcome: 'success' });
    await run.logged(session.id, 3);
    await vi.waitFor(async () => expect((await run.sessions.get(session.id)).session.status).toBe('idle'));

    expect(SessionList.parse(await (await run.json('GET', '/')).json()).map((s) => s.id)).toEqual([session.id]);
    const detail = SessionDetail.parse(await (await run.json('GET', `/${session.id}`)).json());
    expect(detail.session).toMatchObject({ status: 'idle', backendSessionId: 'b1' });
    expect(detail.log.map((e) => e.kind)).toEqual(['user', 'assistant', 'turn-ended']);
    expect(readdirSync(join(root, session.id, 'log'))).toHaveLength(3);

    expect((await run.json('POST', `/${session.id}/messages`, { text: 'Again' })).status).toBe(200);
    expect(run.backendSessions[0]!.received).toEqual(['Hello there', 'Again']);
    expect((await run.json('POST', `/${session.id}/messages`, { text: 'Too soon' })).status).toBe(409);

    run.backendSessions[0]!.emit({ type: 'permission.requested', id: 'p1', tool: 'Bash', title: 'Run', detail: 'ls' });
    await vi.waitFor(async () => expect((await run.sessions.get(session.id)).session.status).toBe('waiting-permission'));
    expect((await run.json('POST', `/${session.id}/permissions/p1`, { decision: 'allow' })).status).toBe(204);
    expect((await run.json('POST', `/${session.id}/permissions/p1`, { decision: 'allow' })).status).toBe(404);
    expect((await run.json('POST', `/${session.id}/interrupt`)).status).toBe(204);

    const patched = OneOffSession.parse(await (await run.json('PATCH', `/${session.id}`, { title: 'Renamed', open: false })).json());
    expect(patched).toMatchObject({ title: 'Renamed', open: false });

    expect(run.hub.map((e) => e.type)).toContain('session.added');
    expect(run.hub.filter((e) => e.type === 'session.event')).not.toHaveLength(0);
    expect(run.hub.at(-1)).toMatchObject({ type: 'session.updated', session: { open: false } });
  });

  it('refuses what is not valid', async () => {
    const run = boot();
    expect((await run.json('POST', '/', { folder: join(folder, 'missing') })).status).toBe(400);
    expect((await run.json('POST', '/', { folder: tmpdir() })).status).toBe(400);
    expect((await run.json('POST', '/', { folder: home })).status).toBe(400);
    expect((await run.json('POST', '/', { folder: join(folder, '..', '..') })).status).toBe(400);
    expect((await run.json('GET', '/nope')).status).toBe(404);
    expect((await run.json('GET', '/..%2Fx')).status).toBe(400);
    const session = OneOffSession.parse(await (await run.json('POST', '/', { folder })).json());
    expect(session.status).toBe('idle');
    expect((await run.json('PATCH', `/${session.id}`, {})).status).toBe(400);
  });

  it('after a restart, shows the lost turn as an error and resumes the backend session on the next message', async () => {
    const first = boot();
    const session = OneOffSession.parse(await (await first.json('POST', '/', { folder, message: 'Start' })).json());
    first.backendSessions[0]!.emit({ type: 'session', sessionId: 'b1' });
    first.backendSessions[0]!.emit({ type: 'permission.requested', id: 'p1', tool: 'Bash', title: 'Run rm', detail: 'rm -rf dist' });
    await first.logged(session.id, 2);
    await vi.waitFor(async () => expect((await first.sessions.get(session.id)).session.backendSessionId).toBe('b1'));
    await first.sessions.closeAll();

    const second = boot();
    await second.sessions.recover();
    const detail = SessionDetail.parse(await (await second.json('GET', `/${session.id}`)).json());
    expect(detail.session).toMatchObject({ status: 'error', backendSessionId: 'b1', title: 'Start' });
    // The request nobody can answer any more is settled, so the tab shows no live Allow or Deny.
    expect(detail.log.filter((e) => e.kind === 'permission-settled')).toHaveLength(1);
    expect(detail.log.at(-1)).toMatchObject({ kind: 'error' });

    expect((await second.json('POST', `/${session.id}/messages`, { text: 'Go on' })).status).toBe(200);
    expect(second.backendSessions[0]).toMatchObject({ resumedFrom: 'b1', received: ['Go on'] });
  });

  it('asks to trust a new folder once, and remembers the answer across restarts', async () => {
    const other = join(home, 'cloned');
    mkdirSync(other);
    const run = boot();
    const refused = await run.json('POST', '/', { folder: other });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ code: 'untrusted-folder' });
    expect((await run.json('POST', '/', { folder: other, trust: true })).status).toBe(201);
    expect((await boot().json('POST', '/', { folder: `${other}/` })).status).toBe(201);
  });

  it('refuses a message to a closed session', async () => {
    const run = boot();
    const session = OneOffSession.parse(await (await run.json('POST', '/', { folder })).json());
    await run.json('PATCH', `/${session.id}`, { open: false });
    expect((await run.json('POST', `/${session.id}/messages`, { text: 'Hi' })).status).toBe(409);
    expect(run.backendSessions).toHaveLength(0);
  });
});

describe('GET /api/folders', () => {
  it('offers the configured repos as quick picks, and nothing without any', async () => {
    const withRepos = folderRoutes.create({ projectFolders: ['/code/drums', '/code/site'] } as unknown as HttpDeps);
    expect(await (await withRepos.request('/')).json()).toEqual(['/code/drums', '/code/site']);
    expect(await (await folderRoutes.create({} as HttpDeps).request('/')).json()).toEqual([]);
  });
});
