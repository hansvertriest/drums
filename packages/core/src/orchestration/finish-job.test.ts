import { describe, expect, it } from 'vitest';
import { createHarness, settle } from '../testing/harness.js';

const setup = async (repos: Array<{ name: string; base: string }> = []) => {
  const harness = createHarness();
  const { workspace } = await harness.services.workspaces.create({ goal: 'Ship paging', mode: 'orchestrated', strategy: 'lean-build', ...(repos.length > 0 ? { repos } : {}) });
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

  it('removes the design and names what was still planned or differing (Q11)', async () => {
    const { session, services, code, ws } = await setup([{ name: 'api', base: 'main' }]);
    const path = services.code.design(ws, 'api');
    code.state.designs.set(path, new Date(Date.UTC(2026, 0, 1)));
    const element = (id: string, status: 'planned' | 'differs' | 'built') =>
      ({ kind: 'mechanic' as const, id, dependsOn: [], symbols: [], files: [], implementations: [], uses: [], undeclared: [], unused: [], design: { status } });
    code.state.models.set(`/workspaces/${ws}/api`, { mechanisms: [element('paging', 'planned'), element('cursor', 'differs'), element('list', 'built')], entities: [], warnings: [] });
    const body = JSON.parse((await session.tool('finish_job', { summary: 'Paging shipped.' })).text);
    expect(body.unbuilt).toEqual([{ repo: 'api', planned: ['paging'], differs: ['cursor'] }]);
    expect(code.state.designs.has(path)).toBe(false);
    expect((await services.posts.list(ws)).at(-1)).toMatchObject({ message: 'Paging shipped.\n\nStill planned, differing or unreadable when the design was removed:\n- api: planned paging; differs cursor' });
  });

  it('names a design that could not be read, though nothing in it is planned', async () => {
    const { session, services, code, ws } = await setup([{ name: 'api', base: 'main' }]);
    const path = services.code.design(ws, 'api');
    code.state.designs.set(path, new Date(Date.UTC(2026, 0, 1)));
    code.state.models.set(`/workspaces/${ws}/api`, { mechanisms: [], entities: [], warnings: [], designError: 'Unexpected token' });
    const body = JSON.parse((await session.tool('finish_job', { summary: 'Paging shipped.' })).text);
    expect(body.unbuilt).toEqual([{ repo: 'api', planned: [], differs: [], error: 'Unexpected token' }]);
    expect(body.designNote).toMatch(/unreadable/);
    expect(code.state.designs.has(path)).toBe(false);
    expect((await services.posts.list(ws)).at(-1)).toMatchObject({ message: 'Paging shipped.\n\nStill planned, differing or unreadable when the design was removed:\n- api: design unreadable: Unexpected token' });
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
