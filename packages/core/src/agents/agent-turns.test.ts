import type { TurnUsage } from '@drums/protocol';
import { describe, expect, it } from 'vitest';
import { createHarness, settle } from '../testing/harness.js';

const usage: TurnUsage = { costUsd: 0.12, inputTokens: 1000, outputTokens: 200, cacheReadTokens: 5000, cacheCreationTokens: 300, durationMs: 4200, numTurns: 3 };

const setup = async (repos: Array<{ name: string; base: string }> = []) => {
  const harness = createHarness();
  const { workspace } = await harness.services.workspaces.create({ goal: 'Add paging', repos });
  const ws = workspace.id;
  const agent = workspace.agents[0]!;
  const turns = () => harness.store.listTurns(ws);
  const announced = () => harness.seen.filter((event) => event.type === 'agent.turn');
  return { ...harness, ws, agent, session: harness.backend.last(), turns, announced };
};

describe('recording turns', () => {
  it('writes down a finished turn with its usage, and announces it', async () => {
    const { session, turns, announced, agent, ws } = await setup();
    session.emit({ type: 'turn.ended', outcome: 'success', usage });
    await settle();
    const [turn] = await turns();
    expect(await turns()).toHaveLength(1);
    expect(turn).toMatchObject({ seq: 1, agent: agent.id, role: agent.role, outcome: 'success', usage });
    expect(Date.parse(turn!.endedAt)).toBeGreaterThan(Date.parse(turn!.startedAt));
    expect(announced()).toEqual([{ type: 'agent.turn', workspace: ws, turn }]);
  });

  it('writes down a failed turn, without usage when the backend had none', async () => {
    const { session, turns, announced } = await setup();
    session.emit({ type: 'turn.ended', outcome: 'error', error: 'Not logged in' });
    await settle();
    expect(await turns()).toEqual([expect.objectContaining({ outcome: 'error' })]);
    expect((await turns())[0]).not.toHaveProperty('usage');
    expect(announced()).toHaveLength(1);
  });

  it('writes down a stopped turn as stopped', async () => {
    const { session, turns, services, ws, agent } = await setup();
    await services.agents.stop(ws, agent.id);
    session.emit({ type: 'turn.ended', outcome: 'error', error: 'interrupted' });
    await settle();
    expect(await turns()).toEqual([expect.objectContaining({ outcome: 'stopped' })]);
  });

  it('writes down a nudged turn and the turn that answers the nudge separately', async () => {
    const { session, turns, code, ws, announced } = await setup([{ name: 'api', base: 'main' }]);
    code.state.uncommitted.add(`/workspaces/${ws}/api`);
    session.emit({ type: 'turn.ended', outcome: 'success', usage });
    await settle();
    code.state.uncommitted.clear();
    session.emit({ type: 'turn.ended', outcome: 'success', usage: { ...usage, costUsd: 0.01 } });
    await settle();
    expect((await turns()).map((turn) => [turn.seq, turn.usage?.costUsd])).toEqual([
      [1, 0.12],
      [2, 0.01],
    ]);
    expect(announced()).toHaveLength(2);
  });

  it('counts each turn of a conversation once', async () => {
    const { session, turns, services, ws, agent } = await setup();
    session.emit({ type: 'turn.ended', outcome: 'success' });
    await settle();
    await services.agents.send(ws, agent.id, 'And now the tests');
    session.emit({ type: 'turn.ended', outcome: 'success' });
    await settle();
    expect(await turns()).toHaveLength(2);
  });
});
