import type { PermissionRequest, Post, Task, Workspace } from '@drums/protocol';
import { describe, expect, it } from 'vitest';
import { createHarness, settle } from '../testing/harness.js';
import { computeMetrics } from './metrics.js';
import { computeRetrospective } from './retrospective.js';

const at = (minutes: number) => new Date(Date.UTC(2026, 0, 1, 12, minutes)).toISOString();
const now = new Date(at(60));

let n = 0;
const task = (title: string, over: Partial<Task> = {}): Task => ({ id: `t${++n}`, by: 'o', role: 'coder', title, instruction: 'x', status: 'done', createdAt: at(n), kind: 'build', ...over });
const planRow = (id: string, steps: Array<{ title: string; role: string }>, status: PermissionRequest['status'] = 'allowed'): PermissionRequest => ({
  id,
  agent: 'o',
  tool: 'propose_plan',
  title: 'Approve the plan',
  detail: '',
  at: at(0),
  status,
  gate: { kind: 'plan', steps },
});
const workspace = (over: Partial<Workspace> = {}): Workspace => ({
  id: 'w1',
  goal: 'Ship paging',
  createdAt: at(0),
  agents: [{ id: 'o', role: 'orchestrator', name: 'Orchestrator', status: 'idle', promptVersion: 0 }, { id: 'c', role: 'coder', name: 'Coder', status: 'idle', promptVersion: 2 }],
  repos: [],
  permissions: [],
  nudges: {},
  handoversInARow: 0,
  mode: 'orchestrated',
  strategy: { id: 'lean-build', version: 1 },
  ...over,
});
const note = (title: string): Post => ({ kind: 'note', seq: 1, agent: 'o', at: at(1), title, message: '' });
const message: Post = { kind: 'message', seq: 2, agent: 'o', at: at(2), text: 'Go on' };

const retro = (ws: Workspace, tasks: Task[], posts: Post[] = [], autonomy: 1 | 2 | 3 = 2) =>
  computeRetrospective({ workspace: ws, tasks, posts, metrics: computeMetrics({ turns: [], tasks, marks: [], now }), autonomy });

describe('computeRetrospective', () => {
  it('holds the plan against what ran: added, dropped and retried steps', () => {
    const ws = workspace({ permissions: [planRow('g1', [{ title: 'API', role: 'coder' }, { title: 'UI', role: 'coder' }, { title: 'Docs', role: 'coder' }])] });
    const api = task('api', { plan: 'g1', status: 'failed' });
    const tasks = [api, task('API again', { plan: 'g1', retryOf: api.id }), task('UI', { plan: 'g1' }), task('Hotfix', { plan: 'g1' })];
    expect(retro(ws, tasks).plan).toEqual({ planned: 3, ran: 2, added: ['Hotfix'], dropped: ['Docs'], retried: ['api'] });
  });

  it('has an empty plan when none was approved', () => {
    const ws = workspace({ permissions: [planRow('g1', [{ title: 'API', role: 'coder' }], 'denied')] });
    expect(retro(ws, [task('API')]).plan).toEqual({ planned: 0, ran: 0, added: ['API'], dropped: [], retried: [] });
  });

  it('counts iterations: retries, review rounds, fix tasks after a review, and partials', () => {
    const tasks = [task('Fix early', { kind: 'fix' }), task('Build', { partial: true }), task('Review', { kind: 'review' }), task('Fix it', { kind: 'fix' }), task('Build', { retryOf: 't1' })];
    expect(retro(workspace(), tasks).iterations).toEqual({ retries: 1, reviewRounds: 1, fixTasks: 1, partials: 1 });
  });

  it('counts what needed you, and holds the stops against the level', () => {
    const ws = workspace({ budgetLifts: 1, permissions: [planRow('g1', [])] });
    const posts = [note('Needs input'), note('Needs input'), note('Asked'), message];
    const result = retro(ws, [task('A')], posts, 2);
    expect(result.neededYou).toEqual({ requestInputs: 2, gateRows: 1, yourMessages: 1, budgetLifts: 1, waitingMs: 0 });
    expect(result.vsIntent).toEqual({ autonomy: 2, expectedStops: 1, actualStops: 3, note: 'Stopped 2 more times than the level expects.' });
    expect(retro(ws, [task('A'), task('B')], [], 1).vsIntent.expectedStops).toBe(3);
    expect(retro(ws, [], [], 3).vsIntent).toMatchObject({ expectedStops: 0, actualStops: 1 });
  });

  it('takes the strategy, prompt versions and cost from what was recorded, in step with the metrics', () => {
    const tasks = [task('Cheap'), task('Dear'), task('Middle'), task('Least')];
    const metrics = computeMetrics({ turns: [], tasks, marks: [], now });
    metrics.byTask = metrics.byTask.map((entry, i) => ({ ...entry, costUsd: [0.5, 3, 1, 0.1][i]! }));
    const result = computeRetrospective({ workspace: workspace(), tasks, posts: [], metrics, autonomy: 3 });
    expect(result.strategy).toEqual({ id: 'lean-build', version: 1 });
    expect(result.promptVersions).toEqual({ orchestrator: 0, coder: 2 });
    expect(result.cost.total).toBe(metrics.usage.costUsd);
    expect(result.cost.topTasks.map((t) => [t.title, t.costUsd])).toEqual([
      ['Dear', 3],
      ['Middle', 1],
      ['Cheap', 0.5],
    ]);
  });
});

describe('the retrospective of a workspace', () => {
  it('is served for an orchestrated workspace, with the plan steps kept on the approved row', async () => {
    const harness = createHarness();
    const { workspace: ws } = await harness.services.workspaces.create({ goal: 'Ship paging', mode: 'orchestrated' });
    const session = harness.backend.last();
    await session.tool('propose_plan', { tasks: [{ title: 'Review', role: 'reviewer' }] });
    session.emit({ type: 'turn.ended', outcome: 'success' });
    await settle();
    const row = (await harness.store.getWorkspace(ws.id))!.permissions.find((r) => r.gate?.kind === 'plan')!;
    expect(row.gate).toEqual({ kind: 'plan', steps: [{ title: 'Review', role: 'reviewer' }] });
    await harness.services.agents.answerPermission(ws.id, ws.agents[0]!.id, row.id, 'allow');
    await settle();
    await session.tool('delegate', { role: 'reviewer', title: 'review', instruction: 'x' });
    await settle();
    expect(await harness.services.tasks.get(ws.id, 't1')).toMatchObject({ kind: 'review' });
    const result = await harness.services.tracking.retrospective(ws.id);
    expect(result.plan).toMatchObject({ planned: 1, ran: 1, added: [], dropped: [] });
    expect(result.vsIntent.autonomy).toBe(2);
  });

  it('is refused for a peer workspace', async () => {
    const harness = createHarness();
    const { workspace: ws } = await harness.services.workspaces.create({ goal: 'Scope' });
    await expect(harness.services.tracking.retrospective(ws.id)).rejects.toThrow(/Only an orchestrated workspace/);
  });
});
