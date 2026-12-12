import type { TaskStatus } from '@drums/protocol';
import { describe, expect, it } from 'vitest';
import { ConflictError, NotFoundError } from '../errors.js';
import { createHarness, settle } from '../testing/harness.js';
import { canMove } from './task-transitions.js';

const setup = async () => {
  const harness = createHarness();
  const { workspace } = await harness.services.workspaces.create({ goal: 'Ship paging' });
  const ws = workspace.id;
  const tasks = harness.services.tasks;
  const create = () => tasks.create(ws, { by: workspace.agents[0]!.id, role: 'coder', title: 'Add paging', instruction: 'Add paging to /items' });
  const changes = () => harness.seen.filter((event) => event.type === 'task.changed');
  return { ...harness, ws, tasks, create, changes, agent: workspace.agents[0]! };
};

const ALL: TaskStatus[] = ['queued', 'running', 'waiting', 'done', 'failed', 'cancelled'];
const ALLOWED = new Set([
  'queued>running',
  'queued>failed',
  'queued>cancelled',
  'running>waiting',
  'running>done',
  'running>failed',
  'running>cancelled',
  'waiting>running',
  'waiting>cancelled',
]);

describe('task transitions', () => {
  it.each(ALL.flatMap((from) => ALL.map((to) => [from, to] as const)))('%s → %s', (from, to) => {
    expect(canMove(from, to)).toBe(ALLOWED.has(`${from}>${to}`));
  });
});

describe('the task service', () => {
  it('creates queued tasks with the next id, and announces each', async () => {
    const { create, changes, ws } = await setup();
    const first = await create();
    const second = await create();
    expect([first.id, second.id]).toEqual(['t1', 't2']);
    expect(first).toMatchObject({ status: 'queued', role: 'coder', title: 'Add paging' });
    expect(first).not.toHaveProperty('startedAt');
    expect(changes()).toEqual([
      { type: 'task.changed', workspace: ws, task: first },
      { type: 'task.changed', workspace: ws, task: second },
    ]);
  });

  it('runs a task through waiting to done, with its agent, times and result', async () => {
    const { create, tasks, ws, changes } = await setup();
    const { id } = await create();
    const running = await tasks.assign(ws, id, 'a9');
    expect(running).toMatchObject({ status: 'running', agent: 'a9', startedAt: expect.any(String) });
    expect((await tasks.wait(ws, id)).status).toBe('waiting');
    expect((await tasks.resume(ws, id)).status).toBe('running');
    const done = await tasks.finish(ws, id, 'Paging added, tests pass');
    expect(done).toMatchObject({ status: 'done', result: 'Paging added, tests pass', endedAt: expect.any(String) });
    expect(changes().map((event) => event.type === 'task.changed' && event.task.status)).toEqual(['queued', 'running', 'waiting', 'running', 'done']);
    expect(await tasks.list(ws)).toEqual([done]);
  });

  it('keeps the reason a task failed', async () => {
    const { create, tasks, ws } = await setup();
    const { id } = await create();
    await tasks.assign(ws, id, 'a9');
    expect(await tasks.fail(ws, id, 'Tests fail')).toMatchObject({ status: 'failed', failure: 'Tests fail', endedAt: expect.any(String) });
  });

  it('sets endedAt once: a final task refuses every further move', async () => {
    const { create, tasks, ws, changes } = await setup();
    const { id } = await create();
    const cancelled = await tasks.cancel(ws, id);
    await expect(tasks.cancel(ws, id)).rejects.toThrow(ConflictError);
    await expect(tasks.assign(ws, id, 'a9')).rejects.toThrow(/is cancelled, so it can't become running/);
    expect((await tasks.get(ws, id)).endedAt).toBe(cancelled.endedAt);
    expect(changes()).toHaveLength(2);
  });

  it('refuses to finish a task that never ran', async () => {
    const { create, tasks, ws } = await setup();
    const { id } = await create();
    await expect(tasks.finish(ws, id, 'done')).rejects.toThrow(ConflictError);
    expect((await tasks.get(ws, id)).status).toBe('queued');
  });

  it('says so for a task that does not exist', async () => {
    const { tasks, ws } = await setup();
    await expect(tasks.assign(ws, 't7', 'a9')).rejects.toThrow(NotFoundError);
    await expect(tasks.get(ws, 't7')).rejects.toThrow(NotFoundError);
  });

  it('keeps the parent and the task a retry repeats', async () => {
    const { tasks, ws, agent } = await setup();
    const parent = await tasks.create(ws, { by: agent.id, role: 'scoper', title: 'Plan', instruction: 'Plan it' });
    const retry = await tasks.create(ws, { by: agent.id, role: 'coder', title: 'Build', instruction: 'Build it', parent: parent.id, retryOf: 't9' });
    expect(retry).toMatchObject({ parent: 't1', retryOf: 't9' });
  });

  it('is part of the workspace state, empty for a workspace without tasks', async () => {
    const { services, ws, create } = await setup();
    expect((await services.workspaces.state(ws)).tasks).toEqual([]);
    const task = await create();
    expect((await services.workspaces.state(ws)).tasks).toEqual([task]);
  });

  it('marks the turns of an agent started for a task with that task', async () => {
    const { store, ws, agent, backend } = await setup();
    await store.updateWorkspace(ws, (w) => ({ ...w, agents: w.agents.map((a) => ({ ...a, task: 't1' })) }));
    backend.last().emit({ type: 'turn.ended', outcome: 'success' });
    await settle();
    expect(await store.listTurns(ws)).toEqual([expect.objectContaining({ agent: agent.id, task: 't1' })]);
  });
});
