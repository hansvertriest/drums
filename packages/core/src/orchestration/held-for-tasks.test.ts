import { describe, expect, it } from 'vitest';
import type { FakeSession } from '../testing/fake-backend.js';
import { createHarness, settle } from '../testing/harness.js';
import { WRAP_UP } from './task-messages.js';

/** An orchestrated workspace with one running task: its agent and its session. */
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
  await end(parentSession);
  await harness.services.orchestrator.delegate(ws, parent.id, { role: 'reviewer', title: 'Review', instruction: 'Review it' });
  await settle();
  const session = harness.backend.last();
  session.emit({ type: 'session', sessionId: 's-sub' });
  await settle();
  const agent = (await harness.services.tasks.get(ws, 't1')).agent!;
  const task = () => harness.services.tasks.get(ws, 't1');
  const errors = async () => (await harness.services.workspaces.state(ws)).steps.filter((step) => step.kind === 'error' && step.agent === agent);
  return { ...harness, ws, agent, session, end, task, errors };
};

describe('held messages for a task agent', () => {
  it('delivers a message held while it reported, and keeps the task open until that turn is over', async () => {
    const { services, ws, agent, session, end, task } = await setup();
    expect(await services.agents.send(ws, agent, 'also check the docs')).toEqual({ held: true });
    await services.orchestrator.report(ws, agent, 'Looks good.');
    await end(session);
    expect(session.received.at(-1)).toContain('also check the docs');
    expect((await task()).status).toBe('running');
    const found = (await services.workspaces.state(ws)).workspace.agents.find((a) => a.id === agent);
    expect(found).toMatchObject({ status: 'running' });
    expect(found?.closed).toBeFalsy();

    await end(session);
    // It did not report again: the report it made stands.
    expect(await task()).toMatchObject({ status: 'done', result: 'Looks good.' });
  });

  it('queues the wrap-up when a message claimed the agent first, and sends it after that turn', async () => {
    const { services, ws, agent, session, end, task, backend } = await setup();
    const limitCalls = services.agents.limitCalls;
    // The user's message lands right between the wrap-up's limit and its delivery.
    services.agents.limitCalls = async (...args) => {
      await limitCalls(...args);
      await services.agents.send(ws, agent, 'and the tests');
    };
    await end(session, 'ceiling');
    const wrapUp = backend.last();
    expect(wrapUp.received).toHaveLength(1);
    expect(wrapUp.received[0]).toContain('and the tests');
    expect((await task()).status).toBe('running');

    // That turn ends: first the nudge to report, then the wrap-up that waited.
    await end(wrapUp);
    await end(wrapUp);
    expect(wrapUp.received.at(-1)).toBe(WRAP_UP);
    expect((await task()).status).toBe('running');
    await services.orchestrator.report(ws, agent, 'Half done.');
    await end(wrapUp);
    expect(await task()).toMatchObject({ status: 'done', partial: true, result: 'Half done.' });
  });

  it('says what it drops when an agent with something held is closed', async () => {
    const { services, ws, agent, errors } = await setup();
    await services.agents.send(ws, agent, 'one more thing');
    await services.agents.close(ws, agent);
    expect((await services.workspaces.state(ws)).held).toEqual([]);
    expect((await errors()).at(-1)).toMatchObject({ text: expect.stringContaining('"one more thing" still held') });
  });
});
