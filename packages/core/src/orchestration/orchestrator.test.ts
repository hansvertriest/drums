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
  /** Delegates and lets the queue start it. */
  const delegate = async (title = 'Review paging', role = 'reviewer', by = parent.id) => {
    const queued = await harness.services.orchestrator.delegate(ws, by, { role, title, instruction: `Check ${title}` });
    await settle();
    const task = await harness.services.tasks.get(ws, queued!.id);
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
    expect(sub).toMatchObject({ parent: 't1', status: 'queued' });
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
    expect(updates()).toEqual([expect.stringMatching(/^<drums-task-update id="t1" status="done" title="Review paging" usage="cost \$0\.00 · 0 calls[^"]*">\nLooks good, one nit\.\n<\/drums-task-update>$/)]);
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

  it('never finishes a task on Stop', async () => {
    const { delegate, endTurn, services, ws, parentSession } = await setup();
    await endTurn(parentSession);
    const stopped = await delegate('Stop');
    await services.agents.stop(ws, stopped.agent);
    await endTurn(stopped.session, 'error');
    expect((await services.tasks.get(ws, 't1')).status).toBe('running');
  });

  it('keeps a task open while subtasks it started are still running', async () => {
    const { delegate, endTurn, services, ws, parentSession } = await setup();
    await endTurn(parentSession);
    const { session, agent } = await delegate();
    await delegate('Dig', 'researcher', agent);
    await services.orchestrator.report(ws, agent, 'Waiting on the research');
    await endTurn(session);
    expect((await services.tasks.get(ws, 't1')).status).toBe('running');
  });

  it('refuses a report from an agent that has no task', async () => {
    const { services, ws, parent } = await setup();
    await expect(services.orchestrator.report(ws, parent.id, 'Done')).rejects.toThrow(ConflictError);
  });
});

describe('the queue', () => {
  it('runs at most three at once, and starts the oldest queued when one finishes', async () => {
    const { delegate, endTurn, services, ws, parentSession } = await setup();
    await endTurn(parentSession);
    const started = [];
    for (const title of ['A', 'B', 'C', 'D', 'E']) started.push(await delegate(title));
    expect((await services.tasks.list(ws)).map((task) => task.status)).toEqual(['running', 'running', 'running', 'queued', 'queued']);
    await services.orchestrator.report(ws, started[1]!.agent, 'B done');
    await endTurn(started[1]!.session);
    expect((await services.tasks.list(ws)).map((task) => task.status)).toEqual(['running', 'done', 'running', 'running', 'queued']);
  });

  it('never runs two Coder tasks at once', async () => {
    const { delegate, services, ws } = await setup();
    await delegate('Code one', 'coder');
    await delegate('Code two', 'coder');
    await delegate('Review', 'reviewer');
    expect((await services.tasks.list(ws)).map((task) => [task.role, task.status])).toEqual([
      ['coder', 'running'],
      ['coder', 'queued'],
      ['reviewer', 'running'],
    ]);
  });
});

describe('questions', () => {
  it('go to the delegating agent, never to the user, and the answer goes back to the sub-agent', async () => {
    const { delegate, endTurn, services, ws, parentSession, agentOf, updates, parent } = await setup();
    await endTurn(parentSession);
    const { session, agent } = await delegate();
    await session.tool('request_input', { reason: 'Which page size?' });
    await endTurn(session);
    expect((await agentOf(agent)).status).toBe('review');
    expect((await services.workspaces.list()).find((w) => w.id === ws)?.status).not.toBe('input');
    expect(await services.tasks.get(ws, 't1')).toMatchObject({ status: 'waiting' });
    expect(session.received.some((text) => text.includes('report_back') && text.startsWith('<drums-system>'))).toBe(false);
    expect(updates()[0]).toMatch(/^<drums-task-update id="t1" status="waiting" title="Review paging" usage="[^"]+">\nWhich page size\?\n<\/drums-task-update>$/);

    await endTurn(parentSession);
    await services.orchestrator.answer(ws, parent.id, 't1', '50 per page');
    await settle();
    expect((await services.tasks.get(ws, 't1')).status).toBe('running');
    expect(session.received.at(-1)).toBe('<drums-task-answer id="t1" from="Scoper">\n50 per page\n</drums-task-answer>');
  });

  it('from a role that talks to the user go to the user: Needs input, the task stays running, no nudge, nothing to the orchestrator', async () => {
    const { delegate, endTurn, services, ws, parentSession, agentOf, updates } = await setup();
    await endTurn(parentSession);
    const { session, agent } = await delegate('Review with the user', 'review-buddy');
    await session.tool('request_input', { reason: 'Ask me anything about the review.' });
    await endTurn(session);
    expect((await agentOf(agent)).status).toBe('input');
    expect(await services.tasks.get(ws, 't1')).toMatchObject({ status: 'running' });
    expect(services.orchestrator.owesReport(ws, agent)).toBe(false);
    expect(session.received.some((text) => text.includes('did not call report_back'))).toBe(false);
    expect(updates()).toEqual([]);
    expect((await services.posts.list(ws)).at(-1)).toMatchObject({ kind: 'note', title: 'Needs input', agent });
    expect(await services.orchestrator.board(ws)).toEqual([expect.objectContaining({ id: 't1', status: 'running', withUser: true })]);

    // The user answers: it works again and owes its report, so a turn without request_input or report_back is nudged.
    await services.agents.send(ws, agent, 'Is the paging off by one?');
    await settle();
    expect(services.orchestrator.owesReport(ws, agent)).toBe(true);
    expect((await services.orchestrator.board(ws))[0]).not.toHaveProperty('withUser');
    await session.tool('request_input', { reason: 'Next question, or say done' });
    await endTurn(session);
    expect((await agentOf(agent)).status).toBe('input');
    expect((await services.tasks.get(ws, 't1')).status).toBe('running');

    // Done: it reports back, and the task finishes with the fix list as usual.
    await services.agents.send(ws, agent, 'done');
    await settle();
    await services.orchestrator.report(ws, agent, 'Fixes: paging. 1 must for coder.');
    await endTurn(session);
    expect(await services.tasks.get(ws, 't1')).toMatchObject({ status: 'done', result: 'Fixes: paging. 1 must for coder.' });
    expect(updates()).toHaveLength(1);
  });

  it('refuses an answer to a task that is not waiting, or not yours', async () => {
    const { delegate, services, ws, parent } = await setup();
    const { agent } = await delegate();
    await expect(services.orchestrator.answer(ws, parent.id, 't1', 'x')).rejects.toThrow(/not waiting/);
    await expect(services.orchestrator.answer(ws, agent, 't1', 'x')).rejects.toThrow(/another agent/);
  });
});

describe('retry and cancel', () => {
  it('retries a failed task as a new one on a fresh agent', async () => {
    const { delegate, endTurn, services, ws, parent, parentSession } = await setup();
    await endTurn(parentSession);
    const { session } = await delegate();
    await endTurn(session, 'error');
    const retry = await services.orchestrator.retry(ws, parent.id, 't1', 'Try with the fixture');
    await settle();
    expect(retry).toMatchObject({ id: 't2', retryOf: 't1', instruction: 'Try with the fixture' });
    expect((await services.tasks.get(ws, 't2')).status).toBe('running');
    await expect(services.orchestrator.retry(ws, parent.id, 't2')).rejects.toThrow(/only a failed task/);
  });

  it('cancels a task with the open tasks under it, and stops their agents', async () => {
    const { delegate, services, ws, parent, agentOf } = await setup();
    const top = await delegate('Top');
    const sub = await delegate('Sub', 'researcher', top.agent);
    const cancelled = await services.orchestrator.cancel(ws, parent.id, 't1');
    await settle();
    expect(cancelled.map((task) => task.id)).toEqual(['t1', 't2']);
    expect((await services.tasks.list(ws)).map((task) => task.status)).toEqual(['cancelled', 'cancelled']);
    expect((await agentOf(top.agent)).closed).toBe(true);
    expect((await agentOf(sub.agent)).closed).toBe(true);
  });
});

describe('a reopened task agent', () => {
  it('ends its turns without finishing the task again or telling the delegating agent, and its questions go to the user', async () => {
    const { delegate, endTurn, parentSession, agentOf, services, ws, updates, backend, parent } = await setup();
    await endTurn(parentSession);
    const { session, agent } = await delegate();
    await services.orchestrator.report(ws, agent, 'Looks good.');
    await endTurn(session);
    expect(updates()).toHaveLength(1);
    const before = await services.posts.list(ws);

    await services.agents.reopen(ws, agent);
    await services.agents.send(ws, agent, 'Why?');
    const resumed = backend.last();
    await endTurn(resumed);
    expect(await services.tasks.get(ws, 't1')).toMatchObject({ status: 'done', result: 'Looks good.' });
    expect((await agentOf(agent)).closed).toBe(true);
    expect(updates()).toHaveLength(1);
    expect(services.orchestrator.pendingFor(ws, parent.id)).toHaveLength(0);

    await services.agents.reopen(ws, agent);
    await services.agents.send(ws, agent, 'And then?');
    await backend.last().tool('request_input', { reason: 'Which file?' });
    await endTurn(backend.last());
    expect((await services.tasks.get(ws, 't1')).status).toBe('done');
    expect(await agentOf(agent)).toMatchObject({ status: 'input', closed: false });
    expect(updates()).toHaveLength(1);
    const after = (await services.posts.list(ws)).slice(before.length);
    expect(after.filter((post) => post.kind === 'task')).toEqual([]);
  });
});
