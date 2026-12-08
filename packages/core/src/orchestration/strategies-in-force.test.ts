import type { StrategySettings } from '@drums/protocol';
import { describe, expect, it } from 'vitest';
import { createHarness, settle } from '../testing/harness.js';
import { STOP_AFTER_RESULT } from './guard-service.js';

const settings = (over: Partial<StrategySettings> = {}): StrategySettings => ({ autonomy: 3, reviews: 'end', taskSize: 'S', ...over });

const setup = async (strategySettings: StrategySettings) => {
  const harness = createHarness();
  await harness.services.strategies.create({ name: 'Careful', whenToUse: 'Careful work', playbook: 'Go slowly and explain.', settings: strategySettings });
  await harness.services.strategies.create({ name: 'Quick', whenToUse: 'Quick work', playbook: 'Go fast.', settings: settings({ autonomy: 3 }) });
  const state = await harness.services.workspaces.create({ goal: 'Ship paging', mode: 'orchestrated', strategy: 'careful' });
  const ws = state.workspace.id;
  const orchestrator = state.workspace.agents[0]!;
  const session = harness.backend.last();
  const endTurn = async (s = session) => {
    s.emit({ type: 'turn.ended', outcome: 'success' });
    await settle();
  };
  return { ...harness, ws, state, orchestrator, session, endTurn };
};

describe('a workspace running a strategy', () => {
  it('pins the version it starts with, and puts the strategy in the orchestrator prompt only', async () => {
    const { state, session, picker, backend, endTurn, services, ws } = await setup(settings({ maxParallel: 4 }));
    expect(state.workspace.strategy).toEqual({ id: 'careful', version: 1 });
    expect(picker.asked).toEqual([]);
    expect(session.options.prompt).toContain('<drums-strategy name="Careful" version="1">');
    expect(session.options.prompt).toContain('Up to 4 tasks run at once.');
    expect(session.options.prompt).toContain('Go slowly and explain.');
    await session.tool('delegate', { role: 'reviewer', title: 'Review', instruction: 'Review it' });
    await endTurn();
    const sub = backend.last();
    expect(sub.options.prompt).not.toContain('<drums-strategy');
    // The strategy's default size, and the version on the task and on every turn.
    expect(await services.tasks.get(ws, 't1')).toMatchObject({ size: 'S', strategy: { id: 'careful', version: 1 } });
    expect((await services.workspaces.state(ws)).workspace.strategy).toEqual({ id: 'careful', version: 1 });
  });

  it('records the strategy on every turn', async () => {
    const { endTurn, store, ws } = await setup(settings());
    await endTurn();
    expect((await store.listTurns(ws))[0]!.strategy).toEqual({ id: 'careful', version: 1 });
  });

  it('suggests a strategy when none is chosen, and falls back to default', async () => {
    const harness = createHarness();
    await harness.services.strategies.create({ name: 'Quick', whenToUse: 'Quick work', playbook: 'Go fast.', settings: settings() });
    harness.picker.answer = async () => [];
    const original = harness.picker.pick.bind(harness.picker);
    harness.picker.pick = async (request) => ({ ...(await original(request)), strategy: 'quick' });
    const { workspace } = await harness.services.workspaces.create({ goal: 'Fix a typo', mode: 'orchestrated' });
    expect(workspace.strategy).toEqual({ id: 'quick', version: 1 });
    harness.picker.pick = async (request) => ({ ...(await original(request)), strategy: 'invented' });
    expect(await harness.services.workspaces.suggestStrategy('Anything')).toEqual({ strategy: 'default' });
  });

  it('switches: pins the new current version and tells the orchestrator, leaving running tasks alone', async () => {
    const { services, ws, session, endTurn } = await setup(settings());
    await session.tool('delegate', { role: 'reviewer', title: 'Review', instruction: 'Review it' });
    await endTurn();
    const updated = await services.workspaces.update(ws, { strategy: 'quick' });
    await settle();
    expect(updated.strategy).toEqual({ id: 'quick', version: 1 });
    expect(session.received.at(-1)).toMatch(/^<drums-strategy-changed name="Quick" version="1">[\s\S]*Go fast\.\n<\/drums-strategy-changed>$/);
    expect((await services.tasks.get(ws, 't1')).status).toBe('running');
    await expect(services.workspaces.update(ws, { strategy: 'nope' })).rejects.toThrow(/No strategy nope/);
  });

  it('refuses a strategy for a peer workspace', async () => {
    const harness = createHarness();
    const { workspace } = await harness.services.workspaces.create({ goal: 'Scope' });
    await expect(harness.services.workspaces.update(workspace.id, { strategy: 'default' })).rejects.toThrow(/Only an orchestrated workspace/);
  });
});

describe('autonomy 1', () => {
  it('stops after each finished task until the user has sent a message', async () => {
    const { services, ws, session, endTurn, store, orchestrator, backend } = await setup(settings({ autonomy: 1 }));
    await session.tool('propose_plan', { tasks: [{ title: 'Review', role: 'reviewer' }, { title: 'Again', role: 'reviewer' }] });
    await endTurn();
    const row = (await store.getWorkspace(ws))!.permissions.find((r) => r.gate?.kind === 'plan')!;
    await services.agents.answerPermission(ws, orchestrator.id, row.id, 'allow');
    await settle();
    await session.tool('delegate', { role: 'reviewer', title: 'Review', instruction: 'Review it' });
    await endTurn();
    const sub = backend.last();
    await sub.tool('report_back', { summary: 'Fine' });
    await endTurn(sub);
    expect(session.received.at(-1)).toContain(STOP_AFTER_RESULT);
    expect((await session.tool('delegate', { role: 'reviewer', title: 'Again', instruction: 'x' })).text).toContain(STOP_AFTER_RESULT);
    await endTurn();
    await services.agents.send(ws, orchestrator.id, 'Good, go on');
    expect((await session.tool('delegate', { role: 'reviewer', title: 'Again', instruction: 'x' })).isError).toBeUndefined();
  });
});
