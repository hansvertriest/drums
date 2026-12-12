import { describe, expect, it } from 'vitest';
import type { FakeSession } from '../testing/fake-backend.js';
import { createHarness, settle } from '../testing/harness.js';
import { TURN_LIMIT, WRAP_UP } from './task-messages.js';

const setup = async () => {
  const harness = createHarness();
  const { workspace } = await harness.services.workspaces.create({ goal: 'Ship paging' });
  const ws = workspace.id;
  const parent = workspace.agents[0]!;
  const parentSession = harness.backend.last();
  const end = async (session: FakeSession, outcome: 'success' | 'ceiling' = 'success') => {
    session.emit({ type: 'turn.ended', outcome });
    await settle();
  };
  const delegate = async (size?: 'S' | 'M' | 'L', role = 'reviewer') => {
    await harness.services.orchestrator.delegate(ws, parent.id, { role, title: 'Review', instruction: 'Review it', ...(size ? { size } : {}) });
    await settle();
    const task = await harness.services.tasks.get(ws, 't1');
    const session = harness.backend.last();
    session.emit({ type: 'session', sessionId: 's-sub' });
    await settle();
    return { task, session, agent: task.agent! };
  };
  return { ...harness, ws, parent, parentSession, end, delegate };
};

describe('the ceiling on model calls', () => {
  it('gives each task the calls of its size, and no limit to anyone else', async () => {
    const { delegate, parentSession, services, ws, parent, backend } = await setup();
    expect(parentSession.options.maxTurns).toBeUndefined();
    const { session, task } = await delegate();
    // Without a size it gets the workspace's default, M without a strategy that says otherwise.
    expect(task.size).toBe('M');
    expect(session.options.maxTurns).toBe(40);
    await services.orchestrator.delegate(ws, parent.id, { role: 'researcher', title: 'Small', instruction: 'x', size: 'S' });
    await settle();
    expect(backend.last().options.maxTurns).toBe(20);
    expect((await services.tasks.get(ws, 't2')).size).toBe('S');
  });

  it('allows one short wrap-up turn in the same session, then finishes the task as partial with the report', async () => {
    const { delegate, end, backend, services, ws, parentSession } = await setup();
    await end(parentSession);
    const { session, agent } = await delegate();
    await end(session, 'ceiling');
    const wrapUp = backend.last();
    expect(wrapUp).not.toBe(session);
    expect(wrapUp.resumedFrom).toBe('s-sub');
    expect(wrapUp.options.maxTurns).toBe(5);
    expect(wrapUp.received).toEqual([WRAP_UP]);
    expect((await services.tasks.get(ws, 't1')).status).toBe('running');

    await services.orchestrator.report(ws, agent, 'Paging API done; the UI is left.');
    await end(wrapUp);
    expect(await services.tasks.get(ws, 't1')).toMatchObject({ status: 'done', partial: true, result: 'Paging API done; the UI is left.' });
    expect(parentSession.received.at(-1)).toContain('status="done" partial="true"');
  });

  it('keeps a Review Buddy reviewing when a turn hits its ceiling: it checks in with the user, with its full calls', async () => {
    const { delegate, end, backend, services, ws, parentSession } = await setup();
    await end(parentSession);
    const { session } = await delegate(undefined, 'review-buddy');
    const sessions = backend.sessions.length;
    for (let turn = 1; turn <= 2; turn++) {
      await end(session, 'ceiling');
      expect(session.received.filter((text) => text === TURN_LIMIT)).toHaveLength(turn);
      expect((await services.tasks.get(ws, 't1')).status).toBe('running');
    }
    // No wrap-up: the same session goes on, and its per-turn calls are not cut down.
    expect(backend.sessions).toHaveLength(sessions);
    expect(session.options.maxTurns).toBe(40);
    expect(session.received).not.toContain(WRAP_UP);
    expect(parentSession.received.some((text) => text.includes('status="done"'))).toBe(false);
  });

  it('ends with what there is when the wrap-up turn reaches its ceiling too', async () => {
    const { delegate, end, backend, services, ws } = await setup();
    const { session } = await delegate();
    session.emit({ type: 'text', text: 'Half of it works.' });
    await end(session, 'ceiling');
    const wrapUp = backend.last();
    await end(wrapUp, 'ceiling');
    expect(await services.tasks.get(ws, 't1')).toMatchObject({ status: 'done', partial: true, result: 'Half of it works.\n\n(stopped at its size)' });
    expect(backend.sessions).toHaveLength(3);
  });

  it('is no failure for an agent without a task', async () => {
    const { parentSession, end, store, ws, services } = await setup();
    await end(parentSession, 'ceiling');
    expect((await store.getWorkspace(ws))!.agents[0]!.status).toBe('idle');
    expect((await services.workspaces.state(ws)).steps.filter((s) => s.kind === 'error')).toEqual([]);
  });
});
