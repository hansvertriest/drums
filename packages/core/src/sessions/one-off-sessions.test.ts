import type { DomainEvent } from '@drums/protocol';
import { describe, expect, it } from 'vitest';
import { createEventBus } from '../events/event-bus.js';
import { createHarness } from '../testing/harness.js';
import { createFakeClaudeCli, createFakeTerminals, recordingClient } from '../testing/fake-terminals.js';
import { createMemoryFolders, createMemorySessionStore } from '../testing/memory-sessions.js';
import type { TranscriptFacts } from '../ports/claude-code-cli.js';
import { CONVERSATION_GONE, createOneOffSessions, QUICK_EXIT_MS, StoredOneOffSession, titleFrom, UNTITLED_SESSION } from './one-off-sessions.js';

/** Lets what an exit set off finish. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

/** The service on fakes, with a clock a test moves by hand. */
function setup() {
  let at = Date.UTC(2026, 0, 1);
  let counter = 0;
  const store = createMemorySessionStore();
  const folders = createMemoryFolders();
  const terminals = createFakeTerminals();
  const cli = createFakeClaudeCli();
  const events = createEventBus();
  const seen: DomainEvent[] = [];
  events.onAny((event) => seen.push(event));
  const sessions = createOneOffSessions({
    store,
    events,
    folders,
    terminals,
    cli,
    clock: { now: () => new Date(at), after: () => () => undefined },
    ids: { next: () => `id${++counter}` },
  });
  const pass = (ms: number) => void (at += ms);
  const status = async (id: string) => (await sessions.get(id)).status;
  return { store, folders, terminals, cli, seen, sessions, pass, status };
}

describe('one-off sessions', () => {
  it('creates an open session with its own Claude session id and starts Claude Code in the folder', async () => {
    const { sessions, terminals, seen } = setup();
    const session = await sessions.create('/code/app');
    expect(session).toMatchObject({ id: 'id1', claudeSessionId: 'id2', folder: '/code/app', title: UNTITLED_SESSION, status: 'running', open: true, cost: { costUsd: 0, turns: 0 } });
    expect(terminals.started).toEqual([{ key: 'id1', spec: { file: '/bin/claude', args: ['--session-id', 'id2'], cwd: '/code/app', env: {} } }]);
    expect(seen.map((e) => e.type)).toEqual(['session.added', 'session.updated']);
    // Never anything a workspace would have (r1).
    expect(seen.some((e) => 'workspace' in e)).toBe(false);
  });

  it('hands the first message to the start, and takes the title from it', async () => {
    const { sessions, terminals } = setup();
    const session = await sessions.create('/code/app', { first: 'Fix the build\nplease' });
    expect(session.title).toBe('Fix the build');
    expect(terminals.started[0]?.spec.args).toEqual(['--session-id', 'id2', 'Fix the build\nplease']);
  });

  it('attaches a client to the running terminal, and starts none twice', async () => {
    const { sessions, terminals } = setup();
    const session = await sessions.create('/code/app');
    const client = recordingClient();
    const attachment = await sessions.attach(session.id, client);
    expect(client.frames).toEqual([{ type: 'output', data: '', replay: true }, { type: 'ready' }]);
    attachment.input('hi\r');
    expect(terminals.terminal(session.id)?.input).toEqual(['hi\r']);
    expect(terminals.started).toHaveLength(1);
  });

  it('marks it exited when Claude Code ends, and resumes it on the next attach', async () => {
    const { sessions, terminals, cli, pass, status } = setup();
    const session = await sessions.create('/code/app');
    cli.transcripts.add(session.claudeSessionId);
    pass(QUICK_EXIT_MS * 10);
    terminals.exit(session.id, { code: 0 });
    await settled();
    expect(await status(session.id)).toBe('exited');
    await sessions.attach(session.id, recordingClient());
    expect(terminals.started.map((s) => s.spec.args)).toEqual([
      ['--session-id', session.claudeSessionId],
      ['--resume', session.claudeSessionId],
    ]);
    expect(await status(session.id)).toBe('running');
  });

  it('calls an exit with a failure code right after the start an error, with the reason', async () => {
    const { sessions, terminals, cli, pass } = setup();
    const session = await sessions.create('/code/app');
    cli.transcripts.add(session.claudeSessionId);
    pass(QUICK_EXIT_MS * 10);
    terminals.exit(session.id, { code: 0 });
    await sessions.attach(session.id, recordingClient());
    pass(500);
    terminals.exit(session.id, { code: 1 });
    await settled();
    expect(await sessions.get(session.id)).toMatchObject({ status: 'error', error: expect.stringMatching(/exited right away \(code 1\)/) });
    // A long run that fails is no failed start.
    await sessions.attach(session.id, recordingClient());
    pass(QUICK_EXIT_MS * 10);
    terminals.exit(session.id, { code: 1 });
    await settled();
    const after = await sessions.get(session.id);
    expect(after.status).toBe('exited');
    expect(after.error).toBeUndefined();
  });

  it('starts fresh under a new Claude session id when asked, and not while it runs', async () => {
    const { sessions, terminals, cli, pass } = setup();
    const session = await sessions.create('/code/app');
    cli.transcripts.add(session.claudeSessionId);
    await expect(sessions.startFresh(session.id)).rejects.toThrow(/still running/);
    pass(100);
    terminals.exit(session.id, { code: 1 });
    await settled();
    const fresh = await sessions.startFresh(session.id);
    expect(fresh).toMatchObject({ status: 'exited', claudeSessionId: 'id3', folder: '/code/app' });
    expect(fresh.error).toBeUndefined();
    await sessions.attach(session.id, recordingClient());
    expect(terminals.started.at(-1)?.spec.args).toEqual(['--session-id', 'id3']);
  });

  it('shows an error, starts nothing and tells the client when the folder is gone', async () => {
    const { sessions, terminals, folders, pass } = setup();
    const session = await sessions.create('/code/app');
    pass(QUICK_EXIT_MS * 10);
    terminals.exit(session.id, { code: 0 });
    folders.missing.add('/code/app');
    const client = recordingClient();
    const attachment = await sessions.attach(session.id, client);
    expect(client.frames).toEqual([{ type: 'exit', error: expect.stringMatching(/no longer exists/) }]);
    expect(await sessions.get(session.id)).toMatchObject({ status: 'error', error: expect.stringMatching(/no longer exists/) });
    attachment.input('ignored');
    expect(terminals.started).toHaveLength(1);
  });

  it('shows an error when Claude Code is missing or fails to spawn', async () => {
    const { sessions, cli, terminals } = setup();
    cli.missing = true;
    expect(await sessions.create('/code/app')).toMatchObject({ status: 'error', error: expect.stringMatching(/not found/) });
    cli.missing = false;
    terminals.failNext = 'posix_spawnp failed.';
    expect(await sessions.create('/code/app')).toMatchObject({ status: 'error', error: 'Could not start Claude Code: posix_spawnp failed.' });
  });

  it('renames, closes (ending the terminal, which is no error) and reopens without starting', async () => {
    const { sessions, terminals, status } = setup();
    const session = await sessions.create('/code/app');
    expect((await sessions.update(session.id, { title: '  Build fix ' })).title).toBe('Build fix');
    await expect(sessions.rename(session.id, ' ')).rejects.toThrow(/empty/);
    // The answer to a close already tells the terminal has exited.
    expect(await sessions.close(session.id)).toMatchObject({ open: false, status: 'exited' });
    expect(terminals.killed).toEqual([session.id]);
    expect(await status(session.id)).toBe('exited');
    await expect(sessions.attach(session.id, recordingClient())).rejects.toThrow(/closed/);
    expect((await sessions.reopen(session.id)).open).toBe(true);
    expect(terminals.started).toHaveLength(1);
  });

  describe('what the transcript tells', () => {
    const facts = (change: Partial<TranscriptFacts> = {}): TranscriptFacts => ({
      tokens: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 100, cacheCreationTokens: 1 },
      turns: 1,
      ...change,
    });

    it('follows the running conversation into cost, title, last-active and activity, telling the hub only of changes', async () => {
      const { sessions, cli, seen } = setup();
      const session = await sessions.create('/code/app');
      expect(cli.watches).toMatchObject([{ claudeSessionId: session.claudeSessionId, folder: '/code/app' }]);
      const watch = cli.watches[0]!;
      const before = seen.length;

      await watch.tell(facts({ costUsd: 0.2, firstPrompt: 'Fix the build\nnow', lastActiveAt: '2026-01-01T00:05:00.000Z', activity: 'working' }));
      await settled();
      expect(await sessions.get(session.id)).toMatchObject({
        title: 'Fix the build',
        cost: { costUsd: 0.2, inputTokens: 10, outputTokens: 5, cacheReadTokens: 100, cacheCreationTokens: 1, turns: 1 },
        lastActiveAt: '2026-01-01T00:05:00.000Z',
        activity: 'working',
      });
      expect(seen.slice(before)).toMatchObject([{ type: 'session.updated', session: { activity: 'working' } }]);

      await watch.tell(facts({ costUsd: 0.2, firstPrompt: 'Fix the build\nnow', lastActiveAt: '2026-01-01T00:05:00.000Z', activity: 'working' }));
      await settled();
      expect(seen.length).toBe(before + 1);

      // No cost-state yet in a later look: the dollars known stay.
      await watch.tell(facts({ firstPrompt: 'Fix the build\nnow', activity: 'idle' }));
      await settled();
      expect(await sessions.get(session.id)).toMatchObject({ cost: { costUsd: 0.2 }, activity: 'idle' });
    });

    it('never retitles a session the user renamed or titled with its first message', async () => {
      const { sessions, cli } = setup();
      const renamed = await sessions.create('/code/a');
      await sessions.rename(renamed.id, 'Mine');
      const titled = await sessions.create('/code/b', { first: 'Given title' });
      await cli.watches[0]!.tell(facts({ firstPrompt: 'Something else' }));
      await cli.watches[1]!.tell(facts({ firstPrompt: 'Something else' }));
      await settled();
      expect((await sessions.get(renamed.id)).title).toBe('Mine');
      expect((await sessions.get(titled.id)).title).toBe('Given title');
    });

    it('stops following on exit, after a last look, and keeps no activity then', async () => {
      const { sessions, cli, terminals } = setup();
      const session = await sessions.create('/code/app');
      await cli.watches[0]!.tell(facts({ activity: 'working' }));
      terminals.exit(session.id, { code: 0 });
      await settled();
      expect(cli.watches[0]!.stopped).toBe(true);
      const after = await sessions.get(session.id);
      expect(after).toMatchObject({ status: 'exited', cost: { inputTokens: 10 } });
      expect(after.activity).toBeUndefined();
    });

    it('keeps the activity a transcript already told when its terminal starts', async () => {
      const { sessions, cli } = setup();
      const session = await sessions.create('/code/app');
      await sessions.close(session.id);
      await sessions.reopen(session.id);
      cli.transcripts.add(session.claudeSessionId);
      cli.already = facts({ activity: 'idle' });
      await sessions.attach(session.id, recordingClient());
      await settled();
      expect(await sessions.get(session.id)).toMatchObject({ status: 'running', activity: 'idle', cost: { inputTokens: 10 } });
    });

    it('a fresh conversation adds to what the old one cost', async () => {
      const { sessions, cli, terminals } = setup();
      const session = await sessions.create('/code/app');
      await cli.watches[0]!.tell(facts({ costUsd: 1 }));
      await settled();
      await sessions.close(session.id);
      await sessions.reopen(session.id);
      const fresh = await sessions.startFresh(session.id);
      expect(fresh.pastCost).toMatchObject({ costUsd: 1, inputTokens: 10 });
      await sessions.attach(session.id, recordingClient());
      expect(terminals.running(session.id)).toBe(true);
      const watch = cli.watches.at(-1)!;
      expect(watch.claudeSessionId).toBe(fresh.claudeSessionId);
      await watch.tell(facts({ costUsd: 0.5, turns: 2 }));
      await settled();
      expect((await sessions.get(session.id)).cost).toEqual({ costUsd: 1.5, inputTokens: 20, outputTokens: 10, cacheReadTokens: 200, cacheCreationTokens: 2, turns: 3 });
    });

    it('follows Claude Code to the conversation /clear or /resume moved it to, keeping what the old one cost', async () => {
      const { sessions, cli, terminals } = setup();
      const session = await sessions.create('/code/app');
      const watch = cli.watches[0]!;
      expect(watch.pid).toBe(terminals.pid(session.id));
      await watch.tell(facts({ costUsd: 1 }));
      await watch.tell(facts({ costUsd: 0.25, turns: 1, firstPrompt: 'After the clear' }), 'cleared-id');
      const moved = await sessions.get(session.id);
      expect(moved).toMatchObject({ claudeSessionId: 'cleared-id', pastCost: { costUsd: 1, inputTokens: 10 }, cost: { costUsd: 1.25, inputTokens: 20, turns: 2 } });

      // Its next start resumes the conversation it moved to.
      cli.transcripts.add('cleared-id');
      terminals.exit(session.id, { code: 0 });
      await settled();
      await sessions.attach(session.id, recordingClient());
      expect(terminals.started.at(-1)?.spec.args).toEqual(['--resume', 'cleared-id']);
    });

    it('calls a begun conversation whose transcript is gone an error, and starting fresh begins a new one', async () => {
      const { sessions, cli, terminals } = setup();
      const session = await sessions.create('/code/app');
      await cli.watches[0]!.tell(facts());
      expect((await sessions.get(session.id)).begun).toBe(true);
      terminals.exit(session.id, { code: 0 });
      await settled();
      // Claude Code cleaned the transcript up.
      await sessions.attach(session.id, recordingClient());
      expect(terminals.running(session.id)).toBe(false);
      expect(await sessions.get(session.id)).toMatchObject({ status: 'error', error: CONVERSATION_GONE });

      const fresh = await sessions.startFresh(session.id);
      expect(fresh.begun).toBeUndefined();
      await sessions.attach(session.id, recordingClient());
      expect(terminals.started.at(-1)?.spec.args).toEqual(['--session-id', fresh.claudeSessionId]);
    });

    it('drops facts of a conversation the session no longer runs', async () => {
      const { sessions, cli, terminals } = setup();
      const listeners: Array<(facts: TranscriptFacts, of: string) => Promise<void> | void> = [];
      const watch = cli.watch.bind(cli);
      cli.watch = (id, folder, changed, pid) => {
        listeners.push(changed);
        return watch(id, folder, changed, pid);
      };
      const session = await sessions.create('/code/app');
      terminals.exit(session.id, { code: 0 });
      await settled();
      const fresh = await sessions.startFresh(session.id);
      // A late telling from the old watch, even one that says it moved, changes nothing.
      await listeners[0]!(facts({ costUsd: 9 }), 'elsewhere');
      await listeners[0]!(facts({ costUsd: 9 }), session.claudeSessionId);
      expect(await sessions.get(session.id)).toMatchObject({ claudeSessionId: fresh.claudeSessionId, cost: { costUsd: 0 } });
    });
  });

  it('after a restart, marks what was running exited', async () => {
    const { sessions, store, status } = setup();
    const session = await sessions.create('/code/app');
    await store.updateSession(session.id, (s) => ({ ...s, activity: 'working' }));
    const next = setup();
    await next.store.createSession(await store.getSession(session.id).then((s) => s!));
    await next.sessions.recover();
    expect(await next.sessions.get(session.id)).toEqual(expect.objectContaining({ status: 'exited' }));
    expect((await next.sessions.get(session.id)).activity).toBeUndefined();
    expect(await status(session.id)).toBe('running');
  });

  it('ignores exits while shutting down', async () => {
    const { sessions, terminals, status } = setup();
    const session = await sessions.create('/code/app');
    await sessions.closeAll();
    expect(terminals.killed).toEqual([session.id]);
    terminals.exit(session.id, { code: 129 });
    await settled();
    expect(await status(session.id)).toBe('running');
  });

  it('works only in folders inside home, and asks to trust a new one once', async () => {
    const { sessions, folders } = setup();
    await expect(sessions.create('relative/path')).rejects.toThrow(/not a folder/);
    await expect(sessions.create('/')).rejects.toThrow(/outside your home/);
    folders.untrusted.add('/code/cloned');
    await expect(sessions.create('/code/cloned')).rejects.toMatchObject({ code: 'untrusted-folder' });
    await sessions.create('/code/cloned', { trust: true });
    expect((await sessions.create('/code/cloned')).folder).toBe('/code/cloned');
  });

  it('lists the most recently active first', async () => {
    const { sessions, terminals, pass } = setup();
    const a = await sessions.create('/a');
    pass(1000);
    const b = await sessions.create('/b');
    expect((await sessions.list()).map((s) => s.id)).toEqual([b.id, a.id]);
    pass(QUICK_EXIT_MS * 10);
    terminals.exit(a.id, { code: 0 });
    await settled();
    expect((await sessions.list()).map((s) => s.id)).toEqual([a.id, b.id]);
    await expect(sessions.get('nope')).rejects.toThrow(/No session/);
  });

  it('runs in the services as `sessions`', async () => {
    const h = createHarness();
    const session = await h.services.sessions.create('/code/app');
    expect(h.terminals.running(session.id)).toBe(true);
  });

  it('titles from the first line, cut short', () => {
    expect(titleFrom('  \n')).toBe(UNTITLED_SESSION);
    expect(titleFrom('x'.repeat(100))).toHaveLength(60);
  });
});

describe('sessions stored by the SDK path', () => {
  const legacy = {
    id: '6f1c1f0e-0000-4000-8000-000000000001',
    folder: '/code/app',
    title: 'Fix it',
    status: 'waiting-permission',
    open: true,
    cost: { costUsd: 0.5, inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheCreationTokens: 0, turns: 2 },
    createdAt: '2026-01-01T00:00:00.000Z',
    lastActiveAt: '2026-01-01T00:01:00.000Z',
  };

  it('resume their backend session as the Claude session, as exited', () => {
    const session = StoredOneOffSession.parse({ ...legacy, backendSessionId: 'b-uuid' });
    expect(session).toEqual({ ...legacy, claudeSessionId: 'b-uuid', status: 'exited', begun: true });
  });

  it('take their own id when they never ran', () => {
    const session = StoredOneOffSession.parse(legacy);
    expect(session.claudeSessionId).toBe(legacy.id);
    expect(session.begun).toBeUndefined();
  });

  it('show an error, not an empty conversation, when Claude Code no longer has the transcript', async () => {
    const { store, sessions, terminals } = setup();
    const migrated = StoredOneOffSession.parse({ ...legacy, backendSessionId: 'b-uuid' });
    await store.createSession(migrated);
    const client = recordingClient();
    await sessions.attach(migrated.id, client);
    expect(terminals.started).toEqual([]);
    expect(await sessions.get(migrated.id)).toMatchObject({ status: 'error', error: CONVERSATION_GONE });
    expect(client.frames).toEqual([{ type: 'exit', error: CONVERSATION_GONE }]);
  });

  it('leave a current one as it is', () => {
    const current = { ...legacy, claudeSessionId: 'c1', status: 'error', error: 'gone' };
    expect(StoredOneOffSession.parse(current)).toEqual(current);
  });
});
