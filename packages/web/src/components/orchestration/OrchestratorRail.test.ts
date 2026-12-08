import type { Agent, PermissionRequest, Post, Task } from '@drums/protocol';
import { mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it } from 'vitest';
import { useAgents } from '../../stores/agents';
import { useMetrics } from '../../stores/metrics';
import { useTasks } from '../../stores/tasks';
import { useThreads } from '../../stores/threads';
import OrchestratorRail from './OrchestratorRail.vue';

const at = '2026-01-01T10:00:00.000Z';
const orchestrator: Agent = { id: 'o', role: 'orchestrator', name: 'Orchestrator', status: 'idle' };
const coder: Agent = { id: 'c', role: 'coder', name: 'Coder', status: 'review', task: 't2', parent: 'o' };
const task = (id: string, status: Task['status'], over: Partial<Task> = {}): Task => ({ id, by: 'o', role: 'coder', title: `Task ${id}`, instruction: 'x', status, createdAt: at, ...over });

const setup = (state: { tasks?: Task[]; agents?: Agent[]; posts?: Post[]; permissions?: PermissionRequest[] }) => {
  useAgents().load(state.agents ?? [orchestrator]);
  useThreads().load(state.posts ?? [], [], state.permissions ?? []);
  useTasks().load(state.tasks ?? []);
  return mount(OrchestratorRail);
};

beforeEach(() => setActivePinia(createPinia()));

describe('the orchestrator rail', () => {
  it('says there are no tasks while it plans, and talks to the orchestrator', () => {
    const rail = setup({ agents: [{ ...orchestrator, status: 'running' }] });
    expect(rail.text()).toContain('No tasks yet.');
    expect(rail.get('.to').text()).toBe('To: Orchestrator');
  });

  it('nests tasks by parent, and shows what waits on you', () => {
    const permissions: PermissionRequest[] = [{ id: 'gate-1', agent: 'o', tool: 'propose_plan', title: 'Approve the plan', detail: '1. A', at, status: 'pending', gate: { kind: 'plan' } }];
    const rail = setup({ tasks: [task('t1', 'running', { role: 'scoper' }), task('t2', 'queued', { parent: 't1' })], permissions });
    expect(rail.get('.you').text()).toBe('You · 1 to approve');
    const nodes = rail.findAll('.node');
    expect(nodes.map((node) => node.find('.title').text())).toEqual(['Task t1', 'Task t2']);
    expect(nodes[1]!.attributes('style')).toContain('padding-left: 22px');
  });

  it("opens a sub-agent's thread read-only, and still sends to the orchestrator about that task", async () => {
    const posts: Post[] = [{ kind: 'note', seq: 1, agent: 'c', at, title: 'Tests fail', message: 'On CI' }];
    const rail = setup({ agents: [orchestrator, coder], tasks: [task('t2', 'failed', { agent: 'c', failure: 'Tests fail' })], posts });
    expect(rail.find('.node.failed').exists()).toBe(true);
    await rail.get('.node').trigger('click');
    expect(rail.get('.crumbs').text()).toContain('t2 · Task t2');
    expect(rail.text()).toContain('Tests fail');
    expect(rail.get('.to').text()).toBe('To: Orchestrator · about t2 “Task t2”');
    await rail.get('.crumbs button').trigger('click');
    expect(rail.find('.crumbs').exists()).toBe(false);
  });

  it('folds the tree into one line', async () => {
    const rail = setup({ tasks: [task('t1', 'running'), task('t2', 'done'), task('t3', 'done')], agents: [{ ...orchestrator, status: 'input' }] });
    await rail.get('.fold').trigger('click');
    expect(rail.get('.summary').text()).toBe('1 running · 2 done · needs you');
  });
});

describe('the timeline', () => {
  it('shows one lane per task, selects a task like the tree, and says when there is none', async () => {
    const empty = setup({});
    await empty.findAll('.views button')[1]!.trigger('click');
    expect(empty.text()).toContain('No tasks yet.');
    setActivePinia(createPinia());
    const rail = setup({ tasks: [task('t1', 'done', { startedAt: at, endedAt: '2026-01-01T10:05:00.000Z' }), task('t2', 'running', { startedAt: at })] });
    await rail.findAll('.views button')[1]!.trigger('click');
    const lanes = rail.findAll('.lane');
    expect(lanes.map((lane) => lane.find('.title').text())).toEqual(['Task t1', 'Task t2']);
    expect(lanes[0]!.find('.run').exists()).toBe(true);
    expect(rail.find('.now').exists()).toBe(true);
    await lanes[1]!.trigger('click');
    expect(rail.get('.crumbs').text()).toContain('t2 · Task t2');
  });
});

describe('cost per task', () => {
  it('shows what each task cost, as the server computed it', () => {
    const rail = setup({ tasks: [task('t1', 'running', { startedAt: at }), task('t2', 'queued')] });
    useMetrics().metrics = { byTask: [{ task: 't1', costUsd: 1.2, calls: 54, avgContext: 38_000, durationMs: 1 }, { task: 't2', costUsd: 0, calls: 0, avgContext: 0, durationMs: 0 }] } as never;
    return rail.vm.$nextTick().then(() => {
      expect(rail.findAll('.node')[0]!.get('.cost').text()).toBe('$1.20 · 54 calls');
      expect(rail.findAll('.node')[1]!.find('.cost').exists()).toBe(false);
    });
  });
});

describe('the tasks store', () => {
  it('keeps the latest of each task, and forgets a selection that is gone', () => {
    const tasks = useTasks();
    tasks.load([task('t1', 'queued')]);
    tasks.selectedId = 't1';
    tasks.upsert(task('t1', 'running'));
    tasks.upsert(task('t2', 'queued', { parent: 'zz' }));
    expect(tasks.tasks.map((t) => t.status)).toEqual(['running', 'queued']);
    expect(tasks.tree.map((node) => node.task.id)).toEqual(['t1', 't2']);
    tasks.load([]);
    expect(tasks.selectedId).toBeUndefined();
  });
});
