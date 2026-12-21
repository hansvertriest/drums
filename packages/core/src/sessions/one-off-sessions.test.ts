import type { TurnUsage } from '@drums/protocol';
import { describe, expect, it } from 'vitest';
import { createHarness, settle } from '../testing/harness.js';
import { createOneOffSessions, IDLE_RELEASE_MS, RESUME_LOST, UNTITLED_SESSION, titleFrom } from './one-off-sessions.js';

const usage: TurnUsage = { costUsd: 0.25, inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheCreationTokens: 0, durationMs: 100, numTurns: 1 };

async function started(firstMessage = 'Fix the build\nplease') {
  const h = createHarness();
  const session = await h.services.sessions.create('/code/app', firstMessage);
  await settle();
  return { h, session, fake: h.backend.last() };
}

/** The service as the next run makes it, over the same store: nothing of the last run's live state. */
const createOneOffSessionsLike = (h: ReturnType<typeof createHarness>) =>
  createOneOffSessions({ store: h.sessionStore, backend: h.backend, events: h.events, clock: { now: () => new Date(), after: () => () => undefined }, ids: { next: () => 'next' }, folders: h.folders });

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
    await h.services.sessions.closeAll();
    await h.services.sessions.recover();
    const { session: after, log } = await h.services.sessions.get(session.id);
    expect(after.status).toBe('error');
    expect(log.at(-1)).toMatchObject({ kind: 'error' });
    await h.services.sessions.send(session.id, 'carry on');
    expect(h.backend.last().resumedFrom).toBe('b1');
  });

  it('after a crash, expires the permission requests nobody can answer any more', async () => {
    const { h, session, fake } = await started();
    fake.emit({ type: 'session', sessionId: 'b1' });
    fake.emit({ type: 'permission.requested', id: 'p1', tool: 'Bash', title: 'Run rm', detail: 'rm -rf dist' });
    await settle();
    // A crash: no closeAll, the next run's service finds the log as it was.
    const next = createOneOffSessionsLike(h);
    await next.recover();
    const { session: after, log } = await next.get(session.id);
    expect(after.status).toBe('error');
    expect(log.slice(-2)).toMatchObject([{ kind: 'permission-settled', id: 'p1', outcome: 'expired' }, { kind: 'error' }]);
    // Recovering again adds nothing: the request is settled.
    await next.recover();
    expect((await next.get(session.id)).log.filter((e) => e.kind === 'permission-settled')).toHaveLength(1);
  });

  it('expires what waits on the user when it shuts down', async () => {
    const { h, session, fake } = await started();
    fake.emit({ type: 'permission.requested', id: 'p1', tool: 'Bash', title: 'Run', detail: 'ls' });
    await settle();
    await h.services.sessions.closeAll();
    expect((await h.services.sessions.get(session.id)).log.at(-1)).toMatchObject({ kind: 'permission-settled', id: 'p1', outcome: 'expired' });
  });

  it('closing during a turn logs it stopped, expires its requests and ends the backend session', async () => {
    const { h, session, fake } = await started();
    fake.emit({ type: 'permission.requested', id: 'p1', tool: 'Bash', title: 'Run', detail: 'ls' });
    await settle();
    const closed = await h.services.sessions.close(session.id);
    expect(closed).toMatchObject({ open: false, status: 'idle' });
    expect((await h.services.sessions.get(session.id)).log.slice(-2)).toMatchObject([
      { kind: 'permission-settled', outcome: 'expired' },
      { kind: 'turn-ended', outcome: 'stopped' },
    ]);
    // What the closed session still reports means nothing.
    fake.emit({ type: 'text', text: 'late' });
    await settle();
    expect(await kinds(h, session.id)).not.toContain('assistant');
  });

  it('refuses a message to a closed session, without starting a backend session', async () => {
    const h = createHarness();
    const session = await h.services.sessions.create('/code/app');
    await h.services.sessions.close(session.id);
    await expect(h.services.sessions.send(session.id, 'hi')).rejects.toThrow(/closed/);
    expect(h.backend.sessions).toHaveLength(0);
  });

  it('clears a Stop that landed after the turn ended before the next turn starts', async () => {
    const { h, session, fake } = await started();
    const state = h.backend.last();
    // The race the review found: Stop reads `working`, the turn ends, then the flag is set.
    const interrupting = h.services.sessions.interrupt(session.id);
    fake.emit({ type: 'turn.ended', outcome: 'success' });
    await interrupting;
    await settle();
    await h.services.sessions.send(session.id, 'next');
    state.emit({ type: 'turn.ended', outcome: 'success' });
    await settle();
    const ends = (await h.services.sessions.get(session.id)).log.filter((e) => e.kind === 'turn-ended');
    expect(ends.map((e) => e.kind === 'turn-ended' && e.outcome).at(-1)).toBe('success');
  });

  it('starts fresh in the same folder when the resume fails, says so in the log, and keeps the new id', async () => {
    const { h, session, fake } = await started();
    fake.emit({ type: 'session', sessionId: 'b1' });
    fake.emit({ type: 'turn.ended', outcome: 'success' });
    await settle();
    await h.services.sessions.close(session.id);
    await h.services.sessions.reopen(session.id);
    await h.services.sessions.send(session.id, 'weeks later');
    const resumed = h.backend.last();
    expect(resumed.resumedFrom).toBe('b1');
    // Claude Code deleted the transcript: the process exits before it reports in.
    resumed.end(new Error('No conversation found with session ID: b1'));
    await settle();
    const fresh = h.backend.last();
    expect(fresh).not.toBe(resumed);
    expect(fresh.resumedFrom).toBeUndefined();
    expect(fresh.options.cwd).toBe('/code/app');
    expect(fresh.received).toEqual(['weeks later']);
    fresh.emit({ type: 'session', sessionId: 'b2' });
    fresh.emit({ type: 'turn.ended', outcome: 'success' });
    await settle();
    const { session: after, log } = await h.services.sessions.get(session.id);
    expect(after).toMatchObject({ backendSessionId: 'b2', status: 'idle' });
    expect(log.map((e) => e.kind).slice(-3)).toEqual(['user', 'notice', 'turn-ended']);
    expect(log.find((e) => e.kind === 'notice')).toMatchObject({ text: RESUME_LOST });
  });

  it('treats a resumed session that ends its turn before it reports in as a failed resume', async () => {
    const { h, session, fake } = await started();
    fake.emit({ type: 'session', sessionId: 'b1' });
    fake.end(new Error('boom'));
    await settle();
    await h.services.sessions.send(session.id, 'again');
    h.backend.last().emit({ type: 'turn.ended', outcome: 'error', error: 'No conversation found' });
    await settle();
    expect(h.backend.sessions).toHaveLength(3);
    expect(h.backend.last()).toMatchObject({ received: ['again'] });
    expect(await kinds(h, session.id)).toContain('notice');
  });

  it('shows an error, and starts nothing, when the folder is gone', async () => {
    const { h, session, fake } = await started();
    fake.emit({ type: 'session', sessionId: 'b1' });
    fake.emit({ type: 'turn.ended', outcome: 'success' });
    await settle();
    await h.services.sessions.close(session.id);
    await h.services.sessions.reopen(session.id);
    h.folders.missing.add('/code/app');
    const after = await h.services.sessions.send(session.id, 'hello?');
    expect(after.status).toBe('error');
    expect(h.backend.sessions).toHaveLength(1);
    expect((await h.services.sessions.get(session.id)).log.at(-1)).toMatchObject({ kind: 'error', message: expect.stringMatching(/no longer exists/) });
  });

  it('shows an error instead of starting fresh when the folder vanished before the failed resume', async () => {
    const { h, session, fake } = await started();
    fake.emit({ type: 'session', sessionId: 'b1' });
    fake.end(new Error('boom'));
    await settle();
    await h.services.sessions.send(session.id, 'again');
    h.folders.missing.add('/code/app');
    h.backend.last().end(new Error('cwd gone'));
    await settle();
    expect(h.backend.sessions).toHaveLength(2);
    const { session: after, log } = await h.services.sessions.get(session.id);
    expect(after.status).toBe('error');
    expect(log.at(-1)).toMatchObject({ kind: 'error', message: expect.stringMatching(/no longer exists/) });
  });

  it('ends the Claude process after 15 idle minutes, keeps the tab, and resumes on the next message', async () => {
    const { h, session, fake } = await started();
    fake.emit({ type: 'session', sessionId: 'b1' });
    fake.emit({ type: 'turn.ended', outcome: 'success' });
    await settle();
    expect(h.timers.of(IDLE_RELEASE_MS)).toBe(1);
    h.timers.fire();
    await settle();
    const after = (await h.services.sessions.get(session.id)).session;
    expect(after).toMatchObject({ open: true, status: 'idle' });
    expect(await kinds(h, session.id)).toEqual(['user', 'turn-ended']);
    await h.services.sessions.send(session.id, 'later');
    expect(h.backend.last()).toMatchObject({ resumedFrom: 'b1', received: ['later'] });
    expect(h.timers.of(IDLE_RELEASE_MS)).toBe(0);
  });

  it('keeps the Claude process while a turn runs', async () => {
    const { h, session, fake } = await started();
    fake.emit({ type: 'turn.ended', outcome: 'success' });
    await settle();
    await h.services.sessions.send(session.id, 'more');
    // The timer from the first turn was cancelled by the send; none is due while it works.
    expect(h.timers.of(IDLE_RELEASE_MS)).toBe(0);
    h.timers.fire();
    await settle();
    expect(h.backend.sessions).toHaveLength(1);
    expect((await h.services.sessions.get(session.id)).session.status).toBe('working');
  });

  it('works only in folders inside home, and asks to trust a new one once', async () => {
    const h = createHarness();
    await expect(h.services.sessions.create('/')).rejects.toThrow(/outside your home/);
    h.folders.untrusted.add('/code/cloned');
    await expect(h.services.sessions.create('/code/cloned')).rejects.toMatchObject({ code: 'untrusted-folder' });
    await h.services.sessions.create('/code/cloned', undefined, { trust: true });
    expect((await h.services.sessions.create('/code/cloned')).folder).toBe('/code/cloned');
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
