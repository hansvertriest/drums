import { describe, expect, it } from 'vitest';
import { NotFoundError } from '../errors.js';
import { createHarness, settle } from '../testing/harness.js';

const setup = async () => {
  const harness = createHarness();
  const { workspace } = await harness.services.workspaces.create({ goal: 'Ship paging' });
  const ws = workspace.id;
  const changed = () => harness.seen.filter((event) => event.type === 'metrics.changed');
  return { ...harness, ws, agent: workspace.agents[0]!, changed, tracking: harness.services.tracking };
};

describe('the tracking service', () => {
  it('sends one metrics.changed for a burst of events, once the second is up', async () => {
    const { services, ws, agent, changed, timers } = await setup();
    await settle();
    timers.fire();
    const before = changed().length;
    for (let i = 0; i < 10; i++) await services.tasks.create(ws, { by: agent.id, role: 'coder', title: `T${i}`, instruction: 'x' });
    await settle();
    expect(changed()).toHaveLength(before);
    timers.fire();
    expect(changed()).toHaveLength(before + 1);
    expect(changed().at(-1)).toEqual({ type: 'metrics.changed', workspace: ws });
  });

  it('marks every status change, from the agent being added on', async () => {
    const { store, ws, agent, backend } = await setup();
    backend.last().emit({ type: 'turn.ended', outcome: 'success' });
    await settle();
    expect((await store.listStatusMarks(ws)).map((mark) => [mark.agent, mark.status])).toEqual([
      [agent.id, 'idle'],
      [agent.id, 'running'],
      [agent.id, 'review'],
    ]);
  });

  it('counts the time an agent waits on you', async () => {
    const { ws, backend, tracking } = await setup();
    await backend.last().tool('request_input', { reason: 'Which provider?' });
    await settle();
    // The harness clock moves a second per reading, so the wait is still open and growing.
    expect((await tracking.metrics(ws)).waitingOnYouMs).toBeGreaterThan(0);
  });

  it('serves turns and tasks as metrics', async () => {
    const { ws, backend, tracking, services, agent } = await setup();
    backend.last().emit({ type: 'turn.ended', outcome: 'success', usage: { costUsd: 0.5, inputTokens: 10, outputTokens: 1, cacheReadTokens: 0, cacheCreationTokens: 0, durationMs: 5, numTurns: 1 } });
    await settle();
    const { id } = await services.tasks.create(ws, { by: agent.id, role: 'coder', title: 'T', instruction: 'x' });
    await services.tasks.assign(ws, id, agent.id);
    await services.tasks.finish(ws, id, 'ok');
    const metrics = await tracking.metrics(ws);
    expect(metrics.usage).toMatchObject({ costUsd: 0.5, turns: 1 });
    expect(metrics.tasks).toMatchObject({ total: 1, done: 1 });
    expect(metrics.avgCycleMs).toBeGreaterThan(0);
  });

  it('refuses a workspace that does not exist', async () => {
    const { tracking } = await setup();
    await expect(tracking.metrics('nope')).rejects.toThrow(NotFoundError);
  });

  it('stops listening when closed', async () => {
    const { services, ws, agent, changed, timers } = await setup();
    await settle();
    timers.fire();
    const before = changed().length;
    await services.close();
    await services.tasks.create(ws, { by: agent.id, role: 'coder', title: 'T', instruction: 'x' });
    timers.fire();
    expect(changed()).toHaveLength(before);
  });
});
