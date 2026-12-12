import type { Autonomy, Budget } from '@drums/protocol';
import { describe, expect, it } from 'vitest';
import type { FakeSession } from '../testing/fake-backend.js';
import { createHarness, settle } from '../testing/harness.js';
import { DESIGN_AFTER_PLAN, DESIGN_FIRST } from './guard-service.js';
import { planText } from './task-messages.js';

const setup = async (autonomy: Autonomy, budget?: Budget) => {
  const harness = createHarness();
  const state = await harness.services.workspaces.create({ goal: 'Ship paging', mode: 'orchestrated', repos: [{ name: 'api', base: 'main' }] });
  const ws = state.workspace.id;
  await harness.services.workspaces.update(ws, { autonomy, ...(budget ? { budget } : {}) });
  const orchestrator = state.workspace.agents[0]!;
  const session = harness.backend.last();
  const endTurn = async (s: FakeSession = session, outcome: 'success' | 'error' = 'success') => {
    s.emit({ type: 'turn.ended', outcome, ...(outcome === 'error' ? { error: 'boom' } : {}) });
    await settle();
  };
  const delegate = (role = 'reviewer', title = 'Review') => session.tool('delegate', { role, title, instruction: `Do ${title}` });
  const status = async () => (await harness.store.getWorkspace(ws))!.agents.find((a) => a.id === orchestrator.id)!.status;
  const rows = async () => (await harness.store.getWorkspace(ws))!.permissions.filter((row) => row.gate);
  const answer = async (id: string, decision: 'allow' | 'deny') => {
    await harness.services.agents.answerPermission(ws, orchestrator.id, id, decision);
    await settle();
  };
  return { ...harness, ws, orchestrator, session, endTurn, delegate, status, rows, answer };
};

describe('autonomy 3', () => {
  it('delegates without asking', async () => {
    const { delegate, rows, services, ws } = await setup(3);
    await delegate();
    await settle();
    expect(await rows()).toEqual([]);
    expect((await services.tasks.get(ws, 't1')).status).toBe('running');
  });
});

describe('autonomy 2', () => {
  it('refuses to delegate before a plan is approved, then delegates under it', async () => {
    const { delegate, session, endTurn, rows, answer, status, services, ws } = await setup(2);
    expect((await delegate()).isError).toBe(true);
    await session.tool('propose_plan', { tasks: [{ title: 'Review', role: 'reviewer' }, { title: 'Fix', role: 'coder' }] });
    await endTurn();
    expect(await status()).toBe('input');
    const [row] = await rows();
    expect(row).toMatchObject({ status: 'pending', title: 'Approve the plan', detail: '1. Review (Reviewer)\n2. Fix (Coder)', gate: { kind: 'plan' } });
    await answer(row!.id, 'allow');
    expect(session.received.at(-1)).toContain('<drums-gate kind="plan" decision="approved">');
    await delegate();
    await settle();
    expect(await services.tasks.get(ws, 't1')).toMatchObject({ status: 'running', plan: row!.id });
  });

  it('keeps a plan row pending however the turn ends', async () => {
    const { session, endTurn, rows } = await setup(2);
    await session.tool('propose_plan', { tasks: [{ title: 'Review', role: 'reviewer' }] });
    await endTurn(session, 'error');
    expect((await rows())[0]!.status).toBe('pending');
  });

  it('lets single Coder delegations through', async () => {
    const { session, endTurn, rows, answer, delegate, services, ws } = await setup(2);
    await session.tool('propose_plan', { tasks: [{ title: 'Fix', role: 'coder' }] });
    await endTurn();
    await answer((await rows())[0]!.id, 'allow');
    await delegate('coder', 'Fix');
    await settle();
    expect((await services.tasks.get(ws, 't1')).status).toBe('running');
  });
});

const PLANNED_MODEL = {
  mechanisms: [
    { kind: 'mechanic' as const, id: 'paging', responsibility: 'Cut lists into pages.', dependsOn: [], symbols: [], files: [], implementations: [], uses: [], undeclared: [], unused: [], design: { status: 'planned' as const } },
  ],
  entities: [],
  warnings: [],
};

describe('a design (Q3)', () => {
  /** Writes api's design a moment after `at`, before anything the clock gives out next. */
  const writeDesign = (harness: Awaited<ReturnType<typeof setup>>, at: string) =>
    harness.code.state.designs.set(harness.services.code.design(harness.ws, 'api'), new Date(Date.parse(at) + 500));

  it('written after the approved plan refuses a Coder until a new plan is approved, and never a Reviewer', async () => {
    const harness = await setup(2);
    const { session, endTurn, rows, answer, delegate, services, ws } = harness;
    await session.tool('propose_plan', { tasks: [{ title: 'Design', role: 'architect' }, { title: 'Build', role: 'coder' }] });
    await endTurn();
    const [first] = await rows();
    await answer(first!.id, 'allow');
    writeDesign(harness, first!.at);
    const refused = await delegate('coder', 'Build');
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain('The design was written after the plan');
    await delegate('reviewer', 'Review the design');
    await settle();
    expect((await services.tasks.get(ws, 't1')).status).toBe('running');
    await session.tool('propose_plan', { tasks: [{ title: 'Build', role: 'coder' }] });
    await endTurn();
    await answer((await rows()).at(-1)!.id, 'allow');
    expect((await delegate('coder', 'Build')).isError).toBeFalsy();
  });

  it('to write first refuses a Coder before the design exists, then until the build plan is approved', async () => {
    const harness = await setup(2);
    const { session, endTurn, rows, answer, delegate, services, ws } = harness;
    await session.tool('propose_plan', { tasks: [{ title: 'Design', role: 'architect' }, { title: 'Build', role: 'coder' }] });
    await endTurn();
    const [first] = await rows();
    await answer(first!.id, 'allow');
    const refused = await delegate('coder', 'Build');
    expect(refused).toEqual({ text: DESIGN_FIRST, isError: true });
    expect((await delegate('architect', 'Design')).isError).toBeFalsy();
    await settle();
    expect((await services.tasks.get(ws, 't1')).status).toBe('running');
    writeDesign(harness, first!.at);
    expect((await delegate('coder', 'Build')).text).toBe(DESIGN_AFTER_PLAN);
    await session.tool('propose_plan', { tasks: [{ title: 'Build', role: 'coder' }] });
    await endTurn();
    await answer((await rows()).at(-1)!.id, 'allow');
    expect((await delegate('coder', 'Build')).isError).toBeFalsy();
  });

  it('written after the plan refuses retrying a failed Coder task', async () => {
    const harness = await setup(2);
    const { session, endTurn, rows, answer, delegate, backend, services, ws } = harness;
    await session.tool('propose_plan', { tasks: [{ title: 'Build', role: 'coder' }] });
    await endTurn();
    const [plan] = await rows();
    await answer(plan!.id, 'allow');
    await delegate('coder', 'Build');
    await settle();
    await endTurn(backend.last(), 'error');
    expect((await services.tasks.get(ws, 't1')).status).toBe('failed');
    writeDesign(harness, plan!.at);
    expect(await session.tool('retry_task', { task: 't1' })).toEqual({ text: DESIGN_AFTER_PLAN, isError: true });
    expect(await services.tasks.list(ws)).toHaveLength(1);
  });

  it('written while a Coder task is queued fails it when it would start', async () => {
    const harness = await setup(2);
    const { session, endTurn, rows, answer, delegate, backend, services, ws } = harness;
    await session.tool('propose_plan', { tasks: [{ title: 'One', role: 'coder' }, { title: 'Two', role: 'coder' }] });
    await endTurn();
    const [plan] = await rows();
    await answer(plan!.id, 'allow');
    await delegate('coder', 'One');
    await delegate('coder', 'Two');
    await settle();
    expect((await services.tasks.list(ws)).map((t) => t.status)).toEqual(['running', 'queued']);
    const first = backend.last();
    writeDesign(harness, plan!.at);
    await first.tool('report_back', { summary: 'Done.' });
    await endTurn(first);
    expect(await services.tasks.get(ws, 't2')).toMatchObject({ status: 'failed', failure: DESIGN_AFTER_PLAN });
    await endTurn();
    expect(session.received.join('\n')).toContain(DESIGN_AFTER_PLAN);
  });

  it('blocks nothing at autonomy 3', async () => {
    const harness = await setup(3);
    writeDesign(harness, new Date(Date.UTC(2030, 0, 1)).toISOString());
    expect((await harness.delegate('coder', 'Build')).isError).toBeFalsy();
  });

  it('is named in the plan row, with the ids still planned', async () => {
    const harness = await setup(2);
    const { session, endTurn, rows, code, ws } = harness;
    code.state.models.set(`/workspaces/${ws}/api`, PLANNED_MODEL);
    writeDesign(harness, new Date(Date.UTC(2025, 0, 1)).toISOString());
    await session.tool('propose_plan', { tasks: [{ title: 'Build', role: 'coder' }] });
    await endTurn();
    expect((await rows())[0]!.detail).toBe(`1. Build (Coder)\n\nDesign (approving this plan approves it):\n- api: planned paging (/workspaces/${ws}/designs/api.dyffle.design.json)`);
  });

  it("is named in the plan row with its path and the Architect's question artifact", async () => {
    const harness = await setup(2);
    const { session, endTurn, rows, answer, delegate, backend, code, ws } = harness;
    await session.tool('propose_plan', { tasks: [{ title: 'Design', role: 'architect' }] });
    await endTurn();
    await answer((await rows())[0]!.id, 'allow');
    await delegate('architect', 'Design');
    await settle();
    const architect = backend.last();
    await architect.tool('artifact_create', { title: 'Paging: open questions', html: '<p>?</p>', note: 'first' });
    code.state.models.set(`/workspaces/${ws}/api`, PLANNED_MODEL);
    writeDesign(harness, new Date(Date.UTC(2025, 0, 1)).toISOString());
    await session.tool('propose_plan', { tasks: [{ title: 'Build', role: 'coder' }] });
    await endTurn();
    expect((await rows()).at(-1)!.detail).toBe(
      `1. Build (Coder)\n\nDesign (approving this plan approves it):\n- api: planned paging (/workspaces/${ws}/designs/api.dyffle.design.json)\nThe Architect's questions: the artifact "Paging: open questions".`,
    );
  });

  it('that does not read refuses the plan, rather than look all built', async () => {
    const harness = await setup(2);
    const { session, endTurn, rows, code, ws } = harness;
    code.state.models.set(`/workspaces/${ws}/api`, { ...PLANNED_MODEL, designError: 'Unexpected end of JSON input' });
    writeDesign(harness, new Date(Date.UTC(2025, 0, 1)).toISOString());
    const refused = await session.tool('propose_plan', { tasks: [{ title: 'Build', role: 'coder' }] });
    expect(refused).toEqual({ text: "A design file can't be read, so the plan can't name it. Fix it, then propose the plan again:\n- api: Unexpected end of JSON input", isError: true });
    await endTurn();
    expect(await rows()).toEqual([]);
  });

  it('that does not read is named so in the plan text', () => {
    expect(planText([{ title: 'Build', role: 'coder' }], () => 'Coder', [{ repo: 'api', path: '/w/designs/api.dyffle.design.json', planned: [], differs: [], error: 'bad JSON' }])).toBe(
      '1. Build (Coder)\n\nDesign (approving this plan approves it):\n- api: design unreadable: bad JSON (/w/designs/api.dyffle.design.json)',
    );
  });
});

describe('autonomy 1', () => {
  it('asks for each Coder delegation, and queues it once allowed', async () => {
    const { session, endTurn, rows, answer, delegate, services, ws } = await setup(1);
    await session.tool('propose_plan', { tasks: [{ title: 'Fix', role: 'coder' }] });
    await endTurn();
    await answer((await rows())[0]!.id, 'allow');
    const result = await delegate('coder', 'Fix');
    expect(JSON.parse(result.text)).toMatchObject({ status: 'waiting for the user' });
    expect(await services.tasks.list(ws)).toEqual([]);
    await endTurn();
    const gate = (await rows()).find((row) => row.gate?.kind === 'delegate')!;
    expect(gate).toMatchObject({ title: 'Delegate to Coder: Fix', detail: 'Do Fix' });
    await answer(gate.id, 'allow');
    expect(await services.tasks.get(ws, 't1')).toMatchObject({ role: 'coder', title: 'Fix' });
    expect(session.received.at(-1)).toContain('It is task t1, queued.');
  });

  it('says so when a delegation is denied, and creates nothing', async () => {
    const { session, endTurn, rows, answer, delegate, services, ws } = await setup(1);
    await session.tool('propose_plan', { tasks: [{ title: 'Fix', role: 'coder' }] });
    await endTurn();
    await answer((await rows())[0]!.id, 'allow');
    await delegate('coder', 'Fix');
    await endTurn();
    await answer((await rows()).find((row) => row.gate?.kind === 'delegate')!.id, 'deny');
    expect(await services.tasks.list(ws)).toEqual([]);
    expect(session.received.at(-1)).toContain('decision="denied"');
  });

  it('lets other roles through under the plan', async () => {
    const { session, endTurn, rows, answer, delegate, services, ws } = await setup(1);
    await session.tool('propose_plan', { tasks: [{ title: 'Review', role: 'reviewer' }] });
    await endTurn();
    await answer((await rows())[0]!.id, 'allow');
    await delegate();
    await settle();
    expect((await services.tasks.get(ws, 't1')).status).toBe('running');
  });
});

describe('the budget', () => {
  it('stops new tasks once reached, asks you once, and a message lets it go on for a quarter more', async () => {
    const { delegate, endTurn, status, services, ws, orchestrator, store } = await setup(3, { tasks: 2 });
    await delegate('reviewer', 'One');
    await delegate('researcher', 'Two');
    await endTurn();
    expect(await status()).toBe('input');
    const notes = (await services.posts.list(ws)).filter((post) => post.kind === 'note' && post.title === 'Budget reached');
    expect(notes).toHaveLength(1);
    expect((await delegate('designer', 'Three')).text).toMatch(/budget is reached/);
    await services.agents.send(ws, orchestrator.id, 'Go on');
    expect((await store.getWorkspace(ws))?.budgetLifts).toBe(1);
    expect((await delegate('designer', 'Three')).isError).toBeUndefined();
  });
});

describe('retries', () => {
  it('stop after two in a row, and ask you', async () => {
    const { delegate, session, endTurn, backend, services, ws, status } = await setup(3);
    await delegate();
    await endTurn();
    for (const id of ['t1', 't2', 't3']) {
      const sub = backend.sessions.find((s) => s.received[0]?.includes(`id="${id}"`))!;
      await endTurn(sub, 'error');
      if (id !== 't3') {
        await session.tool('retry_task', { task: id });
        await endTurn();
      }
    }
    const refused = await session.tool('retry_task', { task: 't3' });
    expect(refused.text).toMatch(/failed after 2 retries/);
    expect(await status()).toBe('input');
    expect((await services.tasks.list(ws)).map((t) => t.status)).toEqual(['failed', 'failed', 'failed']);
  });
});
