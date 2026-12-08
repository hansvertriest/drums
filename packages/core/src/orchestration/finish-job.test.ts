import { describe, expect, it } from 'vitest';
import { createHarness, settle } from '../testing/harness.js';

const setup = async () => {
  const harness = createHarness();
  const { workspace } = await harness.services.workspaces.create({ goal: 'Ship paging', mode: 'orchestrated', strategy: 'lean-build' });
  const ws = workspace.id;
  const session = harness.backend.last();
  const endTurn = async (s = session) => {
    s.emit({ type: 'turn.ended', outcome: 'success' });
    await settle();
  };
  return { ...harness, ws, session, endTurn };
};

describe('finishing a job', () => {
  it('is refused while a task is open', async () => {
    const { session, endTurn } = await setup();
    await session.tool('delegate', { role: 'reviewer', title: 'Review', instruction: 'x' });
    await endTurn();
    const refused = await session.tool('finish_job', { summary: 'Done' });
    expect(refused.isError).toBe(true);
    expect(refused.text).toMatch(/t1 running/);
  });

  it('marks the job finished, says so in the thread and the strip, and answers with the retrospective data', async () => {
    const { session, services, ws } = await setup();
    const result = await session.tool('finish_job', { summary: 'Paging shipped.' });
    const body = JSON.parse(result.text);
    expect(body).toMatchObject({ finished: true, retrospective: { strategy: { id: 'lean-build', version: 0 }, vsIntent: { autonomy: 3 } } });
    expect(body.next).toMatch(/retrospective artifact/);
    expect((await services.workspaces.state(ws)).workspace.finishedAt).toEqual(expect.any(String));
    expect((await services.posts.list(ws)).at(-1)).toMatchObject({ kind: 'note', title: 'Job finished', message: 'Paging shipped.' });
    expect((await services.workspaces.list()).find((w) => w.id === ws)).toMatchObject({ finished: true });
  });

  it('is only for the orchestrator', async () => {
    const { session, endTurn, backend } = await setup();
    await session.tool('delegate', { role: 'reviewer', title: 'Review', instruction: 'x' });
    await endTurn();
    expect(backend.last().options.tools.map((t) => t.id)).not.toContain('finish_job');
    expect(session.options.tools.map((t) => t.id)).toContain('finish_job');
  });
});

describe('a retrospective on request', () => {
  it('sends the orchestrator the data mid-run, without finishing the job', async () => {
    const { session, endTurn, services, ws } = await setup();
    await session.tool('delegate', { role: 'reviewer', title: 'Review', instruction: 'x' });
    await endTurn();
    await services.orchestrator.requestRetrospective(ws);
    await settle();
    const message = session.received.at(-1)!;
    expect(message).toMatch(/^<drums-retro-request>\n\{.*"strategy":\{"id":"lean-build"/);
    expect(message).toContain('then call request_input');
    expect((await services.workspaces.state(ws)).workspace.finishedAt).toBeUndefined();
    expect((await services.tasks.get(ws, 't1')).status).toBe('running');
  });

  it('is refused without an orchestrator', async () => {
    const harness = createHarness();
    const { workspace } = await harness.services.workspaces.create({ goal: 'Scope' });
    await expect(harness.services.orchestrator.requestRetrospective(workspace.id)).rejects.toThrow(/no orchestrator/);
  });
});
