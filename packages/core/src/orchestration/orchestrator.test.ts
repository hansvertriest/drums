import { describe, expect, it } from 'vitest';
import { ConflictError, InvalidError } from '../errors.js';
import type { FakeSession } from '../testing/fake-backend.js';
import { createHarness, settle } from '../testing/harness.js';

const setup = async () => {
  const harness = createHarness();
  const { workspace } = await harness.services.workspaces.create({ goal: 'Ship paging' });
  const ws = workspace.id;
  const parent = workspace.agents[0]!;
  const parentSession = harness.backend.last();
  const endTurn = async (session: FakeSession, outcome: 'success' | 'error' = 'success') => {
    session.emit({ type: 'turn.ended', outcome, ...(outcome === 'error' ? { error: 'Tests crashed' } : {}) });
    await settle();
  };
  const agentOf = async (id: string) => (await harness.store.getWorkspace(ws))!.agents.find((a) => a.id === id)!;
  const delegate = async (title = 'Review paging') => {
    const task = await harness.services.orchestrator.delegate(ws, parent.id, { role: 'reviewer', title, instruction: `Check ${title}` });
    return { task, session: harness.backend.last(), agent: task.agent! };
  };
  const updates = () => parentSession.received.filter((text) => text.includes('<drums-task-update'));
  return { ...harness, ws, parent, parentSession, endTurn, agentOf, delegate, updates };
};

describe('delegating', () => {
  it('creates a running task and starts a fresh agent on it, linked to the task and the delegating agent', async () => {
    const { delegate, agentOf, parent, services, ws } = await setup();
    const { task, session, agent } = await delegate();
    expect(task).toMatchObject({ id: 't1', status: 'running', role: 'reviewer', by: parent.id, agent });
    expect(await agentOf(agent)).toMatchObject({ role: 'reviewer', task: 't1', parent: parent.id });
    expect(session.received[0]).toMatch(/<drums-task id="t1" title="Review paging" from="Scoper">\nCheck Review paging\n<\/drums-task>/);
    expect(session.received[0]).toContain('report_back');
    const posts = await services.posts.list(ws);
    expect(posts.filter((p) => p.kind === 'task').map((p) => p.kind === 'task' && [p.agent, p.event])).toEqual([
      [parent.id, 'delegated'],
      [agent, 'received'],
    ]);
  });

  it('refuses a role that does not exist', async () => {
    const { services, ws, parent } = await setup();
    await expect(services.orchestrator.delegate(ws, parent.id, { role: 'juggler', title: 'x', instruction: 'y' })).rejects.toThrow(InvalidError);
  });

  it('makes a task delegated by a task agent a subtask', async () => {
    const { delegate, services, ws } = await setup();
    const { agent } = await delegate();
    const sub = await services.orchestrator.delegate(ws, agent, { role: 'researcher', title: 'Dig', instruction: 'Dig in' });
    expect(sub.parent).toBe('t1');
  });
});

describe('reporting back', () => {
  it('finishes the task with the report when the turn ends, closes the agent and tells the delegating agent once', async () => {
    const { delegate, endTurn, parentSession, agentOf, services, ws, updates } = await setup();
    await endTurn(parentSession);
    const { session, agent } = await delegate();
    await services.orchestrator.report(ws, agent, 'Looks good, one nit.');
    await endTurn(session);
    expect(await services.tasks.get(ws, 't1')).toMatchObject({ status: 'done', result: 'Looks good, one nit.' });
    expect((await agentOf(agent)).closed).toBe(true);
    expect(updates()).toEqual(['<drums-task-update id="t1" status="done" title="Review paging">\nLooks good, one nit.\n</drums-task-update>']);
    expect((await services.posts.list(ws)).at(-1)).toMatchObject({ kind: 'task', event: 'done', text: 'Looks good, one nit.' });
  });

  it('nudges once without a report, then finishes with its last words and says there was none', async () => {
    const { delegate, endTurn, services, ws, parentSession } = await setup();
    await endTurn(parentSession);
    const { session } = await delegate();
    session.emit({ type: 'text', text: 'All fine.' });
    await endTurn(session);
    expect(session.received.at(-1)).toContain('did not call report_back');
    expect((await services.tasks.get(ws, 't1')).status).toBe('running');
    await endTurn(session);
    expect(await services.tasks.get(ws, 't1')).toMatchObject({ status: 'done', result: 'All fine.\n\n(no report)' });
  });

  it('waits while the delegating agent runs, and then sends what came in as one message', async () => {
    const { delegate, endTurn, parentSession, services, ws, updates, parent } = await setup();
    const first = await delegate('One');
    const second = await delegate('Two');
    for (const { session, agent } of [first, second]) {
      await services.orchestrator.report(ws, agent, `Done ${agent}`);
      await endTurn(session);
    }
    expect(updates()).toEqual([]);
    expect(services.orchestrator.pendingFor(ws, parent.id)).toHaveLength(2);
    await endTurn(parentSession);
    expect(updates()).toHaveLength(1);
    expect(updates()[0]).toMatch(/id="t1"[\s\S]*<\/drums-task-update>\n\n<drums-task-update id="t2"/);
  });

  it('fails the task when its turn fails, and keeps the agent open to read', async () => {
    const { delegate, endTurn, parentSession, services, ws, agentOf, updates } = await setup();
    await endTurn(parentSession);
    const { session, agent } = await delegate();
    await endTurn(session, 'error');
    expect(await services.tasks.get(ws, 't1')).toMatchObject({ status: 'failed', failure: 'Tests crashed' });
    expect((await agentOf(agent)).closed).toBeUndefined();
    expect(updates()[0]).toContain('status="failed"');
  });

  it('never finishes a task on Stop or when its agent asks a question', async () => {
    const { delegate, endTurn, services, ws, parentSession } = await setup();
    await endTurn(parentSession);
    const asking = await delegate('Ask');
    await asking.session.tool('request_input', { reason: 'Which page size?' });
    await endTurn(asking.session);
    const stopped = await delegate('Stop');
    await services.agents.stop(ws, stopped.agent);
    await endTurn(stopped.session, 'error');
    expect((await services.tasks.list(ws)).map((task) => task.status)).toEqual(['running', 'running']);
  });

  it('keeps a task open while subtasks it started are still running', async () => {
    const { delegate, endTurn, services, ws, parentSession } = await setup();
    await endTurn(parentSession);
    const { session, agent } = await delegate();
    await services.orchestrator.delegate(ws, agent, { role: 'researcher', title: 'Dig', instruction: 'Dig in' });
    await services.orchestrator.report(ws, agent, 'Waiting on the research');
    await endTurn(session);
    expect((await services.tasks.get(ws, 't1')).status).toBe('running');
  });

  it('refuses a report from an agent that has no task', async () => {
    const { services, ws, parent } = await setup();
    await expect(services.orchestrator.report(ws, parent.id, 'Done')).rejects.toThrow(ConflictError);
  });
});
