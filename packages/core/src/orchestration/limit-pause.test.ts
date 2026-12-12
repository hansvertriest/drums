import { describe, expect, it } from 'vitest';
import type { FakeSession } from '../testing/fake-backend.js';
import { createHarness, settle } from '../testing/harness.js';
import { CARRY_ON, carryOnMessage } from './limit-pause.js';
import { nextToStart } from './scheduler.js';

const UNTIL = '2026-01-02T06:00:00.000Z';
const AFTER = new Date('2026-01-02T06:01:00.000Z');

const setup = async () => {
  const harness = createHarness();
  const { workspace } = await harness.services.workspaces.create({ goal: 'Ship paging' });
  const ws = workspace.id;
  const parent = workspace.agents[0]!;
  const parentSession = harness.backend.last();
  const endTurn = async (session: FakeSession, extra: object = {}) => {
    session.emit({ type: 'turn.ended', outcome: 'success', ...extra });
    await settle();
  };
  const delegate = async (title: string) => {
    const queued = await harness.services.orchestrator.delegate(ws, parent.id, { role: 'reviewer', title, instruction: title });
    await settle();
    const task = await harness.services.tasks.get(ws, queued!.id);
    return { task, session: harness.backend.sessions.find((s) => s.received[0]?.includes(`id="${task.id}"`))!, agent: task.agent! };
  };
  const limit = (session: FakeSession, until: string | undefined = UNTIL) => endTurn(session, { outcome: 'limited', ...(until ? { until } : {}) });
  return { ...harness, ws, parent, parentSession, endTurn, delegate, limit };
};

describe('the usage limit', () => {
  it('pauses the task without failing it, and resumes the same session after the reset', async () => {
    const { delegate, limit, services, ws, wallClock, backend, store } = await setup();
    const { session, agent } = await delegate('Review');
    session.emit({ type: 'session', sessionId: 's-sub' });
    await limit(session);
    expect(await services.tasks.get(ws, 't1')).toMatchObject({ status: 'waiting', waitingFor: { kind: 'limit', until: UNTIL } });
    const record = (await store.getWorkspace(ws))!.agents.find((a) => a.id === agent)!;
    expect(record).toMatchObject({ status: 'idle', sessionId: 's-sub' });
    expect((await services.workspaces.state(ws)).steps.filter((s) => s.kind === 'error')).toEqual([]);
    expect(wallClock.pending()).toEqual([AFTER]);

    const sessions = backend.sessions.length;
    wallClock.advanceTo(AFTER);
    await settle();
    expect(session.received.at(-1)).toBe(CARRY_ON);
    expect(backend.sessions.length).toBe(sessions);
    const carried = (await services.told.list(ws, agent)).turns.at(-1)!;
    expect(carried.parts).toEqual([expect.objectContaining({ id: carryOnMessage.id, kind: 'wrapper', text: CARRY_ON })]);
    expect((await services.tasks.get(ws, 't1')).status).toBe('running');
  });

  it('starts nothing queued while it holds, and starts it after', async () => {
    const { delegate, limit, services, ws, wallClock } = await setup();
    const first = await delegate('One');
    await limit(first.session);
    for (const title of ['Two', 'Three', 'Four']) await services.orchestrator.delegate(ws, (await services.tasks.get(ws, 't1')).by, { role: 'researcher', title, instruction: title });
    await settle();
    expect((await services.tasks.list(ws)).map((t) => t.status)).toEqual(['waiting', 'queued', 'queued', 'queued']);
    wallClock.advanceTo(AFTER);
    await settle();
    expect((await services.tasks.list(ws)).map((t) => t.status)).toEqual(['running', 'running', 'running', 'queued']);
  });

  it('holds updates for the delegating agent until the reset', async () => {
    const { delegate, limit, services, ws, wallClock, parentSession, endTurn } = await setup();
    await endTurn(parentSession);
    const one = await delegate('One');
    const two = await delegate('Two');
    await limit(one.session);
    await services.orchestrator.report(ws, two.agent, 'Two is done');
    await endTurn(two.session);
    expect(parentSession.received.some((text) => text.includes('Two is done'))).toBe(false);
    wallClock.advanceTo(AFTER);
    await settle();
    expect(parentSession.received.at(-1)).toContain('Two is done');
  });

  it('tries again hourly when the reset time is unknown', async () => {
    const { delegate, limit, wallClock } = await setup();
    const { session } = await delegate('Review');
    await limit(session, undefined);
    const [wake] = wallClock.pending();
    expect(wake).toBeDefined();
  });

  it('pauses the orchestrator itself the same way', async () => {
    const harness = createHarness();
    const { workspace } = await harness.services.workspaces.create({ goal: 'x', mode: 'orchestrated' });
    const session = harness.backend.last();
    session.emit({ type: 'turn.ended', outcome: 'limited', until: UNTIL });
    await settle();
    harness.wallClock.advanceTo(AFTER);
    await settle();
    expect(session.received.at(-1)).toBe(CARRY_ON);
    expect((await harness.store.getWorkspace(workspace.id))!.agents[0]!.status).toBe('running');
  });

  it('leaves an agent in a peer workspace waiting for you', async () => {
    const { parentSession, limit, wallClock, store, ws } = await setup();
    await limit(parentSession);
    expect(wallClock.pending()).toEqual([]);
    expect((await store.getWorkspace(ws))!.agents[0]!.status).toBe('idle');
  });

  it('leaves a reopened agent closed and holds nothing: its task is over', async () => {
    const { delegate, limit, endTurn, services, ws, wallClock, backend, store } = await setup();
    const { session, agent } = await delegate('Review');
    await services.orchestrator.report(ws, agent, 'Fine.');
    await endTurn(session);
    await services.agents.reopen(ws, agent);
    await services.agents.send(ws, agent, 'Why?');
    await limit(backend.last());
    expect(wallClock.pending()).toEqual([]);
    expect((await store.getWorkspace(ws))!.agents.find((a) => a.id === agent)!.closed).toBe(true);
    expect((await services.tasks.get(ws, 't1')).status).toBe('done');
    await services.orchestrator.delegate(ws, (await services.tasks.get(ws, 't1')).by, { role: 'researcher', title: 'Next', instruction: 'Next' });
    await settle();
    expect((await services.tasks.get(ws, 't2')).status).toBe('running');
  });

  it('drops a paused agent that was closed meanwhile, instead of retrying it forever', async () => {
    const { delegate, limit, services, ws, wallClock, store } = await setup();
    const { session, agent } = await delegate('Review');
    await limit(session);
    await store.updateWorkspace(ws, (w) => ({ ...w, agents: w.agents.map((a) => (a.id === agent ? { ...a, closed: true } : a)) }));
    await services.orchestrator.delegate(ws, (await services.tasks.get(ws, 't1')).by, { role: 'researcher', title: 'Next', instruction: 'Next' });
    await settle();
    expect((await services.tasks.get(ws, 't2')).status).toBe('queued');
    wallClock.advanceTo(AFTER);
    await settle();
    expect(session.received.at(-1)).not.toBe(CARRY_ON);
    expect(wallClock.pending()).toEqual([]);
    expect((await services.tasks.get(ws, 't2')).status).toBe('running');
  });

  it('rebuilds the resumes after a restart', async () => {
    const { delegate, limit, services, wallClock } = await setup();
    const { session } = await delegate('Review');
    await limit(session);
    services.orchestrator.close();
    expect(wallClock.pending()).toEqual([]);
    await services.orchestrator.recover();
    expect(wallClock.pending()).toEqual([AFTER]);
  });
});

describe('nextToStart while blocked', () => {
  const queued = { id: 't1', by: 'o', role: 'reviewer', title: 'x', instruction: 'y', status: 'queued' as const, createdAt: UNTIL };
  const limits = { maxParallel: 3, exclusive: () => false };

  it('starts nothing before the block ends, and as usual after', () => {
    expect(nextToStart([queued], { ...limits, blockedUntil: AFTER, now: new Date(UNTIL) })).toEqual([]);
    expect(nextToStart([queued], { ...limits, blockedUntil: AFTER, now: new Date('2026-01-02T07:00:00.000Z') })).toEqual(['t1']);
  });
});
