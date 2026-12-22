import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEventBus, createOneOffSessions, type Services, type TerminalSpec } from '@drums/core';
import { createNodeWebSocket } from '@hono/node-ws';
import { OneOffSession, SessionList, TerminalServerFrame, type HubEvent, type TerminalClientFrame } from '@drums/protocol';
import { Hono } from 'hono';
import { WebSocket } from 'ws';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClaudeCodeCli } from '../../adapters/claude-code/cli.js';
import { createFsSessionStore } from '../../adapters/fs-store/sessions.js';
import { createTerminalHost, type Pty } from '../../adapters/pty/terminal-host.js';
import { createFsFolders } from '../../adapters/system/folders.js';
import { onError } from '../errors.js';
import { sameOriginOnly } from '../guard.js';
import { listen, type Listening } from '../listen.js';
import { toHubEvent } from '../hub-stream.js';
import type { HttpDeps } from '../route-group.js';
import { folderRoutes } from './folders.js';
import { sessionRoutes } from './sessions.js';
import { terminalRoutes } from './terminal.js';

/** A pty that only records: the test plays Claude Code. */
class FakePty implements Pty {
  readonly pid = 4242;
  written: string[] = [];
  killed = false;
  private data?: (data: string) => void;
  private exit?: (exit: { exitCode: number }) => void;
  constructor(readonly spec: TerminalSpec) {}
  onData(listener: (data: string) => void) {
    this.data = listener;
  }
  onExit(listener: (exit: { exitCode: number }) => void) {
    this.exit = listener;
  }
  write(data: string) {
    this.written.push(data);
  }
  resize() {}
  kill() {
    this.killed = true;
    this.exit?.({ exitCode: 129 });
  }
  emit(data: string) {
    this.data?.(data);
  }
  end(exitCode: number) {
    this.exit?.({ exitCode });
  }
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
/** One server run: the same files under `root`, a fresh terminal host and bus, at a time the test moves. */
function boot() {
  const ptys: FakePty[] = [];
  const events = createEventBus();
  const hub: HubEvent[] = [];
  events.onAny((event) => {
    const out = toHubEvent(event);
    if (out) hub.push(out);
  });
  let n = 0;
  let at = Date.UTC(2026, 0, 1);
  const clock = { now: () => new Date(at), after: () => () => {} };
  const configDir = join(root, 'claude');
  const sessions = createOneOffSessions({
    store: createFsSessionStore(join(root, 'sessions')),
    events,
    clock,
    ids: { next: () => `s${++booted}x${++n}` },
    folders: createFsFolders({ home, trustFile: join(root, 'trusted-folders.json'), trusted: [folder] }),
    terminals: createTerminalHost({
      clock,
      spawn: (spec) => {
        const pty = new FakePty(spec);
        ptys.push(pty);
        return pty;
      },
    }),
    cli: createClaudeCodeCli({ binary: '/opt/claude', env: { PATH: '/bin' }, configDir, pollMs: 5 }),
  });
  const deps = { services: { sessions } as unknown as Services } as HttpDeps;
  const app = sessionRoutes.create(deps);
  app.onError(onError);
  const json = (method: string, path: string, body?: unknown) =>
    app.request(path, { method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  /** Claude Code wrote a transcript for this conversation, as it does after the first message. */
  const transcript = (session: OneOffSession, lines = '{}\n') => {
    const dir = join(configDir, 'projects', session.folder.replace(/[^A-Za-z0-9]/g, '-'));
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${session.claudeSessionId}.jsonl`), lines);
  };
  const later = (ms: number) => void (at += ms);
  return { sessions, ptys, hub, json, transcript, later, events, deps };
}

describe('one-off session routes', () => {
  it('create, list, get, rename, close, with the hub events and the record on disk', async () => {
    const run = boot();
    const created = await run.json('POST', '/', { folder, message: 'Hello there' });
    expect(created.status).toBe(201);
    const session = OneOffSession.parse(await created.json());
    expect(session).toMatchObject({ folder, title: 'Hello there', status: 'running', open: true });
    expect(run.ptys[0]?.spec).toMatchObject({ file: '/opt/claude', args: ['--session-id', session.claudeSessionId, 'Hello there'], cwd: folder });

    expect(SessionList.parse(await (await run.json('GET', '/')).json()).map((s) => s.id)).toEqual([session.id]);
    expect(OneOffSession.parse(await (await run.json('GET', `/${session.id}`)).json())).toEqual(session);
    expect(readdirSync(join(root, 'sessions', session.id))).toEqual(['session.json']);

    const patched = OneOffSession.parse(await (await run.json('PATCH', `/${session.id}`, { title: 'Renamed', open: false })).json());
    // Closing ends the terminal before it answers: the answer, the record and the last hub event all say so.
    expect(patched).toMatchObject({ title: 'Renamed', open: false, status: 'exited' });
    expect(run.ptys[0]?.killed).toBe(true);
    expect((await run.sessions.get(session.id)).status).toBe('exited');

    expect(run.hub.map((e) => e.type)).toContain('session.added');
    expect(run.hub.at(-1)).toMatchObject({ type: 'session.updated', session: { status: 'exited', open: false } });
    // Gone with the SDK path.
    expect((await run.json('POST', `/${session.id}/messages`, { text: 'Hi' })).status).toBe(404);
  });

  it('tells the hub what the transcript says, as Claude Code writes it', async () => {
    const run = boot();
    const session = OneOffSession.parse(await (await run.json('POST', '/', { folder })).json());
    run.transcript(
      session,
      [
        { type: 'user', message: { role: 'user', content: 'Plot a course to Mars' }, timestamp: '2026-01-01T00:01:00.000Z' },
        { type: 'assistant', message: { id: 'm1', stop_reason: 'end_turn', usage: { input_tokens: 120, output_tokens: 30, cache_read_input_tokens: 400 } }, timestamp: '2026-01-01T00:02:00.000Z' },
        { type: 'cost-state', totalCostUSD: 0.42 },
      ]
        .map((line) => JSON.stringify(line))
        .join('\n') + '\n',
    );
    await vi.waitFor(() =>
      expect(run.hub.at(-1)).toMatchObject({
        type: 'session.updated',
        session: { id: session.id, title: 'Plot a course to Mars', activity: 'idle', lastActiveAt: '2026-01-01T00:02:00.000Z', cost: { inputTokens: 120, outputTokens: 30, cacheReadTokens: 400, costUsd: 0.42, turns: 1 } },
      }),
    );
    expect((await run.sessions.get(session.id)).cost.costUsd).toBe(0.42);
    await run.sessions.closeAll();
  });

  it('on a resume, tells what the transcript already says, while the terminal runs', async () => {
    const first = boot();
    const session = OneOffSession.parse(await (await first.json('POST', '/', { folder })).json());
    first.transcript(session, `${JSON.stringify({ type: 'user', message: { content: 'Count the stars' } })}\n${JSON.stringify({ type: 'assistant', message: { id: 'm1', stop_reason: 'end_turn', usage: { input_tokens: 7, output_tokens: 3 } } })}\n`);
    await vi.waitFor(() => expect(first.hub.at(-1)).toMatchObject({ session: { cost: { inputTokens: 7 } } }));
    await first.sessions.closeAll();

    const second = boot();
    await second.sessions.recover();
    await second.sessions.attach(session.id, { send: () => undefined });
    expect(second.ptys[0]?.spec.args).toEqual(['--resume', session.claudeSessionId]);
    await vi.waitFor(() => expect(second.hub.at(-1)).toMatchObject({ type: 'session.updated', session: { status: 'running', activity: 'idle', title: 'Count the stars', cost: { inputTokens: 7, outputTokens: 3 } } }));
    await second.sessions.closeAll();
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
    expect(session.status).toBe('running');
    expect((await run.json('PATCH', `/${session.id}`, {})).status).toBe(400);
  });

  it('after a restart, shows a running session as exited and resumes it on the next attach', async () => {
    const first = boot();
    const session = OneOffSession.parse(await (await first.json('POST', '/', { folder, message: 'Start' })).json());
    first.transcript(session);
    await first.sessions.closeAll();

    const second = boot();
    await second.sessions.recover();
    expect(OneOffSession.parse(await (await second.json('GET', `/${session.id}`)).json())).toMatchObject({ status: 'exited', title: 'Start', claudeSessionId: session.claudeSessionId });
    await second.sessions.attach(session.id, { send: () => undefined });
    expect(second.ptys[0]?.spec.args).toEqual(['--resume', session.claudeSessionId]);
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
});

describe('the terminal WebSocket', () => {
  /** The session routes and the terminal route behind the API's guard, on a real server. */
  async function serveTerminal(run: ReturnType<typeof boot>) {
    const app = new Hono();
    const websockets = createNodeWebSocket({ app });
    app.onError(onError);
    app.use('/api/*', sameOriginOnly('127.0.0.1', []));
    for (const group of [sessionRoutes, terminalRoutes]) {
      const routes = group.create({ ...run.deps, upgradeWebSocket: websockets.upgradeWebSocket });
      routes.onError(onError);
      app.route(group.path, routes);
    }
    const listening = await listen({ app, websockets }, 0, '127.0.0.1');
    servers.push(listening);
    return `127.0.0.1:${listening.port}`;
  }
  const servers: Listening[] = [];
  afterEach(async () => {
    await Promise.all(servers.splice(0).map((s) => s.close()));
  });

  /** A socket and the frames it got. `next(type)` waits for the next frame of that type. */
  function connect(url: string, origin?: string) {
    const socket = new WebSocket(url, origin ? { origin } : {});
    const frames: TerminalServerFrame[] = [];
    socket.on('message', (data: Buffer) => frames.push(TerminalServerFrame.parse(JSON.parse(data.toString()))));
    const opened = new Promise<number>((resolve) => {
      socket.once('open', () => resolve(101));
      socket.once('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
      socket.once('error', () => resolve(0));
    });
    const send = (frame: TerminalClientFrame) => socket.send(JSON.stringify(frame));
    const seen = (count: number) => vi.waitFor(() => expect(frames.length).toBeGreaterThanOrEqual(count));
    return { socket, frames, opened, send, seen };
  }

  it('refuses another origin or host before anything starts', async () => {
    const run = boot();
    const host = await serveTerminal(run);
    const session = OneOffSession.parse(await (await run.json('POST', '/', { folder })).json());
    run.ptys[0]?.end(0);
    await vi.waitFor(async () => expect((await run.sessions.get(session.id)).status).toBe('exited'));
    expect(await connect(`ws://${host}/api/sessions/${session.id}/terminal`, 'http://evil.example').opened).toBe(403);
    const port = host.split(':')[1];
    expect(await connect(`ws://localhost.evil.example:${port}/api/sessions/${session.id}/terminal`).opened).toBe(0);
    expect(await connect(`ws://${host}/api/sessions/nope/terminal`, `http://${host}`).opened).toBe(404);
    expect(run.ptys).toHaveLength(1);
  });

  it('refuses Origin: null, as sandboxed artifacts send it', async () => {
    const run = boot();
    const host = await serveTerminal(run);
    const session = OneOffSession.parse(await (await run.json('POST', '/', { folder })).json());
    expect(await connect(`ws://${host}/api/sessions/${session.id}/terminal`, 'null').opened).toBe(403);
  });

  it('lets a socket without Origin through, as the API lets such requests through: browsers always send one', async () => {
    const run = boot();
    const host = await serveTerminal(run);
    const session = OneOffSession.parse(await (await run.json('POST', '/', { folder })).json());
    const client = connect(`ws://${host}/api/sessions/${session.id}/terminal`);
    expect(await client.opened).toBe(101);
    await client.seen(2);
    expect(client.frames.at(-1)).toEqual({ type: 'ready' });
    client.socket.close();
  });

  it('replays, streams both ways, and restarts fresh after an exit', async () => {
    const run = boot();
    const host = await serveTerminal(run);
    const session = OneOffSession.parse(await (await run.json('POST', '/', { folder })).json());
    run.ptys[0]?.emit('welcome');
    const client = connect(`ws://${host}/api/sessions/${session.id}/terminal`, `http://${host}`);
    expect(await client.opened).toBe(101);
    await client.seen(2);
    expect(client.frames).toEqual([{ type: 'output', data: 'welcome', replay: true }, { type: 'ready' }]);

    client.send({ type: 'input', data: 'hi\r' });
    client.send({ type: 'resize', cols: 100, rows: 30 });
    await vi.waitFor(() => expect(run.ptys[0]?.written).toEqual(['hi\r']));
    run.ptys[0]?.emit('there');
    await client.seen(3);
    expect(client.frames[2]).toEqual({ type: 'output', data: 'there' });

    run.ptys[0]?.end(1);
    await client.seen(4);
    expect(client.frames[3]).toEqual({ type: 'exit', code: 1 });
    await vi.waitFor(async () => expect((await run.sessions.get(session.id)).status).toBe('error'));

    client.send({ type: 'restart', fresh: true });
    await client.seen(6);
    expect(client.frames.slice(4)).toEqual([{ type: 'output', data: '', replay: true }, { type: 'ready' }]);
    const fresh = await run.sessions.get(session.id);
    expect(fresh).toMatchObject({ status: 'running' });
    expect(fresh.claudeSessionId).not.toBe(session.claudeSessionId);
    expect(run.ptys[1]?.spec.args).toEqual(['--session-id', fresh.claudeSessionId]);
    // Junk is ignored, not fatal.
    client.socket.send('not json');
    client.socket.close();
  });
});

describe('GET /api/folders', () => {
  it('offers the configured repos as quick picks, and nothing without any', async () => {
    const withRepos = folderRoutes.create({ projectFolders: ['/code/drums', '/code/site'] } as unknown as HttpDeps);
    expect(await (await withRepos.request('/')).json()).toEqual(['/code/drums', '/code/site']);
    expect(await (await folderRoutes.create({} as HttpDeps).request('/')).json()).toEqual([]);
  });
});
