import type { TurnUsage } from '@drums/protocol';
import { describe, expect, it } from 'vitest';
import { createHarness, settle } from '../testing/harness.js';
import { UNTITLED_SESSION, titleFrom } from './one-off-sessions.js';

const usage: TurnUsage = { costUsd: 0.25, inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheCreationTokens: 0, durationMs: 100, numTurns: 1 };

async function started(firstMessage = 'Fix the build\nplease') {
  const h = createHarness();
  const session = await h.services.sessions.create('/code/app', firstMessage);
  await settle();
  return { h, session, fake: h.backend.last() };
}

const kinds = (h: ReturnType<typeof createHarness>, id: string) => h.services.sessions.get(id).then(({ log }) => log.map((e) => e.kind));

describe('one-off sessions', () => {
  it('creates an untitled idle open session in an existing folder, without starting a backend session', async () => {
    const h = createHarness();
    const session = await h.services.sessions.create('/code/app');
    expect(session).toMatchObject({ folder: '/code/app', title: UNTITLED_SESSION, status: 'idle', open: true, cost: { costUsd: 0, turns: 0 } });
    expect(h.backend.sessions).toHaveLength(0);
    expect(h.seen.filter((e) => e.type === 'session.added')).toHaveLength(1);
    await expect(h.services.sessions.create('relative/path')).rejects.toThrow(/not a folder/);
  });

  it('starts a plain backend session in the folder with the first message, titled after it', async () => {
    const { h, session, fake } = await started();
    expect(fake.options).toMatchObject({ cwd: '/code/app', plain: true, tools: [] });
    expect(fake.received).toEqual(['Fix the build\nplease']);
    expect(session).toMatchObject({ title: 'Fix the build', status: 'working' });
    expect(await kinds(h, session.id)).toEqual(['user']);
  });

  it('logs the turn, sums its cost and records the backend session id once', async () => {
    const { h, session, fake } = await started();
    fake.emit({ type: 'session', sessionId: 'b1' });
    fake.emit({ type: 'text', text: 'On it.' });
    fake.emit({ type: 'step', tool: 'Bash', summary: 'npm test' });
    fake.emit({ type: 'turn.ended', outcome: 'success', usage });
    fake.emit({ type: 'session', sessionId: 'b2' });
    await settle();
    const { session: after, log } = await h.services.sessions.get(session.id);
    expect(after).toMatchObject({ backendSessionId: 'b1', status: 'idle', cost: { costUsd: 0.25, inputTokens: 10, turns: 1 } });
    expect(log.map((e) => e.kind)).toEqual(['user', 'assistant', 'tool', 'turn-ended']);
    expect(log.map((e) => e.seq)).toEqual([1, 2, 3, 4]);
    expect(h.seen.filter((e) => e.type === 'session.event')).toHaveLength(4);
    // Never anything a workspace would have (r1).
    expect(h.seen.some((e) => 'workspace' in e)).toBe(false);
  });

  it('refuses a second message while it works, and keeps the title on later messages', async () => {
    const { h, session, fake } = await started();
    await expect(h.services.sessions.send(session.id, 'more')).rejects.toThrow(/still working/);
    fake.emit({ type: 'turn.ended', outcome: 'success' });
    await settle();
    const next = await h.services.sessions.send(session.id, 'Now the docs');
    expect(next.title).toBe('Fix the build');
    expect(fake.received).toEqual(['Fix the build\nplease', 'Now the docs']);
    expect(h.backend.sessions).toHaveLength(1);
  });

  it('waits on the user for permissions and goes back to work once answered', async () => {
    const { h, session, fake } = await started();
    fake.emit({ type: 'permission.requested', id: 'p1', tool: 'Bash', title: 'Run rm', detail: 'rm -rf dist' });
    await settle();
    expect((await h.services.sessions.get(session.id)).session.status).toBe('waiting-permission');
    await h.services.sessions.respondPermission(session.id, 'p1', 'allow');
    expect(fake.answers).toEqual([{ id: 'p1', decision: 'allow' }]);
    expect((await h.services.sessions.get(session.id)).session.status).toBe('working');
    await expect(h.services.sessions.respondPermission(session.id, 'p1', 'deny')).rejects.toThrow(/waits on/);
  });

  it('marks an interrupted turn stopped and expires what still waited', async () => {
    const { h, session, fake } = await started();
    fake.emit({ type: 'permission.requested', id: 'p1', tool: 'Edit', title: 'Edit', detail: 'a.ts' });
    await settle();
    await h.services.sessions.interrupt(session.id);
    expect(fake.interrupted).toBe(1);
    fake.emit({ type: 'turn.ended', outcome: 'error', error: 'aborted' });
    await settle();
    const { session: after, log } = await h.services.sessions.get(session.id);
    expect(after.status).toBe('idle');
    expect(log.slice(-2)).toMatchObject([
      { kind: 'permission-settled', id: 'p1', outcome: 'expired' },
      { kind: 'turn-ended', outcome: 'stopped' },
    ]);
  });

  it('shows an error when the backend dies, and resumes by backend session id on the next message', async () => {
    const { h, session, fake } = await started();
    fake.emit({ type: 'session', sessionId: 'b1' });
    await settle();
    fake.end(new Error('boom'));
    await settle();
    expect((await h.services.sessions.get(session.id)).session.status).toBe('error');
    await h.services.sessions.send(session.id, 'again');
    expect(h.backend.last().resumedFrom).toBe('b1');
    expect(h.backend.last().received).toEqual(['again']);
  });

  it('renames, closes (ending the backend session) and reopens', async () => {
    const { h, session, fake } = await started();
    fake.emit({ type: 'session', sessionId: 'b1' });
    await settle();
    await h.services.sessions.update(session.id, { title: '  Build fix ' });
    const closed = await h.services.sessions.update(session.id, { open: false });
    expect(closed).toMatchObject({ title: 'Build fix', open: false, status: 'idle' });
    expect((await kinds(h, session.id)).at(-1)).toBe('turn-ended');
    expect((await h.services.sessions.update(session.id, { open: true })).open).toBe(true);
    await h.services.sessions.send(session.id, 'back');
    expect(h.backend.last().resumedFrom).toBe('b1');
    await expect(h.services.sessions.rename(session.id, ' ')).rejects.toThrow(/empty/);
  });

  it('after a restart, turns a turn in progress into an error that the next message resumes from', async () => {
    const { h, session, fake } = await started();
    fake.emit({ type: 'session', sessionId: 'b1' });
    await settle();
    h.services.sessions.closeAll();
    await h.services.sessions.recover();
    const { session: after, log } = await h.services.sessions.get(session.id);
    expect(after.status).toBe('error');
    expect(log.at(-1)).toMatchObject({ kind: 'error' });
    await h.services.sessions.send(session.id, 'carry on');
    expect(h.backend.last().resumedFrom).toBe('b1');
  });

  it('lists the most recently active first', async () => {
    const h = createHarness();
    const a = await h.services.sessions.create('/a');
    const b = await h.services.sessions.create('/b');
    expect((await h.services.sessions.list()).map((s) => s.id)).toEqual([b.id, a.id]);
    await h.services.sessions.send(a.id, 'hi');
    expect((await h.services.sessions.list()).map((s) => s.id)).toEqual([a.id, b.id]);
    await expect(h.services.sessions.get('nope')).rejects.toThrow(/No session/);
  });

  it('titles from the first line, cut short', () => {
    expect(titleFrom('  \n')).toBe(UNTITLED_SESSION);
    expect(titleFrom('x'.repeat(100))).toHaveLength(60);
  });
});
