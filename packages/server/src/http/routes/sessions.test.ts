import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEventBus, createOneOffSessions, type AgentBackend, type AgentEvent, type AgentSessionOptions, type Services } from '@drums/core';
import { OneOffSession, SessionDetail, SessionList, type HubEvent } from '@drums/protocol';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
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

/** The service writes files as it follows the backend: give it real time to catch up. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

let root: string;
let folder: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'drums-sessions-'));
  folder = mkdtempSync(join(tmpdir(), 'drums-folder-'));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(folder, { recursive: true, force: true });
});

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
    ids: { next: () => `s${Date.now()}${++n}` },
    folders: createFsFolders(),
  });
  const app = sessionRoutes.create({ services: { sessions } as unknown as Services } as HttpDeps);
  app.onError(onError);
  const json = (method: string, path: string, body?: unknown) =>
    app.request(path, { method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { sessions, backendSessions, hub, json };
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
    await settle();

    expect(SessionList.parse(await (await run.json('GET', '/')).json()).map((s) => s.id)).toEqual([session.id]);
    const detail = SessionDetail.parse(await (await run.json('GET', `/${session.id}`)).json());
    expect(detail.session).toMatchObject({ status: 'idle', backendSessionId: 'b1' });
    expect(detail.log.map((e) => e.kind)).toEqual(['user', 'assistant', 'turn-ended']);
    expect(readdirSync(join(root, session.id, 'log'))).toHaveLength(3);

    expect((await run.json('POST', `/${session.id}/messages`, { text: 'Again' })).status).toBe(200);
    expect(run.backendSessions[0]!.received).toEqual(['Hello there', 'Again']);
    expect((await run.json('POST', `/${session.id}/messages`, { text: 'Too soon' })).status).toBe(409);

    run.backendSessions[0]!.emit({ type: 'permission.requested', id: 'p1', tool: 'Bash', title: 'Run', detail: 'ls' });
    await settle();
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
    await settle();
    first.sessions.closeAll();

    const second = boot();
    await second.sessions.recover();
    const detail = SessionDetail.parse(await (await second.json('GET', `/${session.id}`)).json());
    expect(detail.session).toMatchObject({ status: 'error', backendSessionId: 'b1', title: 'Start' });
    expect(detail.log.map((e) => e.kind)).toEqual(['user', 'error']);

    expect((await second.json('POST', `/${session.id}/messages`, { text: 'Go on' })).status).toBe(200);
    expect(second.backendSessions[0]).toMatchObject({ resumedFrom: 'b1', received: ['Go on'] });
  });
});

describe('GET /api/folders', () => {
  it('offers the configured repos as quick picks, and nothing without any', async () => {
    const withRepos = folderRoutes.create({ projectFolders: ['/code/drums', '/code/site'] } as unknown as HttpDeps);
    expect(await (await withRepos.request('/')).json()).toEqual(['/code/drums', '/code/site']);
    expect(await (await folderRoutes.create({} as HttpDeps).request('/')).json()).toEqual([]);
  });
});
