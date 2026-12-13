import { describe, expect, it, vi } from 'vitest';
import { InvalidError } from '../errors.js';
import { createHarness, settle } from '../testing/harness.js';
import { formatBriefing } from './briefing.js';

const usage = (input: number) => ({ costUsd: 1, inputTokens: input, outputTokens: 10, cacheReadTokens: 0, cacheCreationTokens: 0, durationMs: 1, numTurns: 1 });

const orchestrated = async () => {
  const harness = createHarness();
  const state = await harness.services.workspaces.create({ goal: 'Ship paging', mode: 'orchestrated' });
  const ws = state.workspace.id;
  // Level 3: no approvals, so these tests delegate straight away. The gates have their own tests.
  await harness.store.updateWorkspace(ws, (w) => ({ ...w, autonomy: 3 }));
  const orchestrator = state.workspace.agents[0]!;
  const session = harness.backend.last();
  const endTurn = async (s = session, extra: object = {}) => {
    s.emit({ type: 'turn.ended', outcome: 'success', ...extra });
    await settle();
  };
  return { ...harness, ws, state, orchestrator, session, endTurn };
};

describe('an orchestrated workspace', () => {
  it('starts exactly one Orchestrator on the goal, on the default strategy, without asking the picker', async () => {
    const { state, orchestrator, session, picker } = await orchestrated();
    expect(state.workspace.mode).toBe('orchestrated');
    expect(state.workspace.agents).toHaveLength(1);
    expect(orchestrator.role).toBe('orchestrator');
    expect(picker.asked).toHaveLength(0);
    expect(state.workspace.strategy).toEqual({ id: 'lean-build', version: 0 });
    expect(session.received[0]).toMatch(/roles you can delegate to:[\s\S]*reviewer: [\s\S]*Ship paging$/);
    expect(session.received[0]).not.toContain('orchestrator:');
    expect(session.options.tools.map((t) => t.id)).toContain('delegate');
    expect(session.options.tools.map((t) => t.id)).not.toContain('handover');
  });

  it('gives its sub-agents report_back instead of handover, and no roles to hand over to', async () => {
    const { session, endTurn, backend } = await orchestrated();
    await session.tool('delegate', { role: 'reviewer', title: 'Review', instruction: 'Review it' });
    await endTurn();
    const sub = backend.last();
    const ids = sub.options.tools.map((t) => t.id);
    expect(ids).toContain('report_back');
    expect(ids).not.toContain('handover');
    expect(sub.received[0]).not.toContain('roles you can hand over to');
    expect(sub.received[0]).toContain("You don't hand over");
  });

  it('opened by name, waits for the first message: it becomes the goal and starts the orchestrator on it', async () => {
    const { services, backend, picker } = createHarness();
    const { workspace } = await services.workspaces.create({ title: 'Paging', mode: 'orchestrated' });
    expect(workspace).toMatchObject({ title: 'Paging', goal: '', agents: [], strategy: { id: 'lean-build', version: 0 } });
    expect(workspace.id).toMatch(/^paging-/);
    expect(picker.asked).toHaveLength(0);
    expect(backend.sessions).toHaveLength(0);
    const orchestrator = await services.workspaces.begin(workspace.id, 'Ship paging');
    expect(orchestrator.role).toBe('orchestrator');
    const after = await services.workspaces.state(workspace.id);
    expect(after.workspace.goal).toBe('Ship paging');
    expect(after.workspace.agents.map((a) => a.id)).toEqual([orchestrator.id]);
    expect(backend.last().received[0]).toMatch(/goal: Ship paging[\s\S]*Ship paging$/);
    await expect(services.workspaces.begin(workspace.id, 'Again')).rejects.toThrow(InvalidError);
  });

  it('can begin again when starting the orchestrator failed, with the goal taken back meanwhile', async () => {
    const { services } = createHarness();
    const { workspace } = await services.workspaces.create({ title: 'Paging', mode: 'orchestrated' });
    vi.spyOn(services.agents, 'start').mockRejectedValueOnce(new Error('broken role'));
    await expect(services.workspaces.begin(workspace.id, 'Ship paging')).rejects.toThrow('broken role');
    expect((await services.workspaces.state(workspace.id)).workspace).toMatchObject({ goal: '', agents: [] });
    const orchestrator = await services.workspaces.begin(workspace.id, 'Ship paging');
    const after = await services.workspaces.state(workspace.id);
    expect(after.workspace.goal).toBe('Ship paging');
    expect(after.workspace.agents.map((a) => a.id)).toEqual([orchestrator.id]);
  });

  it('refuses Add agent before the orchestrator starts, and begin once archived', async () => {
    const { services } = createHarness();
    const { workspace } = await services.workspaces.create({ title: 'Paging', mode: 'orchestrated' });
    await expect(services.agents.add(workspace.id, 'Review it')).rejects.toThrow('send it your first message');
    await services.workspaces.archive(workspace.id);
    await expect(services.workspaces.begin(workspace.id, 'Ship paging')).rejects.toThrow('archived');
    expect((await services.workspaces.state(workspace.id)).workspace).toMatchObject({ goal: '', agents: [] });
  });

  it('starts only from the first message in an orchestrated workspace opened without a goal', async () => {
    const { services } = createHarness();
    const peer = await services.workspaces.create({ title: 'Loose' });
    expect(peer.workspace.agents).toEqual([]);
    await expect(services.workspaces.begin(peer.workspace.id, 'Go')).rejects.toThrow(InvalidError);
    const started = await services.workspaces.create({ goal: 'Ship paging', mode: 'orchestrated' });
    await expect(services.workspaces.begin(started.workspace.id, 'Go')).rejects.toThrow(InvalidError);
  });

  it('refuses agents picked by the caller', async () => {
    const harness = createHarness();
    await expect(harness.services.workspaces.create({ goal: 'x', mode: 'orchestrated', agents: [{ role: 'scoper', instruction: 'x' }] })).rejects.toThrow(InvalidError);
  });
});

describe('a peer workspace', () => {
  it('never starts, picks or hands over to the orchestrator', async () => {
    const harness = createHarness();
    await expect(harness.services.workspaces.create({ goal: 'x', agents: [{ role: 'orchestrator', instruction: 'x' }] })).rejects.toThrow(/only in an orchestrated workspace/);
    const { workspace } = await harness.services.workspaces.create({ goal: 'Scope' });
    expect(workspace.mode).toBeUndefined();
    expect(harness.picker.asked[0]!.candidates.map((c) => c.id)).not.toContain('orchestrator');
    const session = harness.backend.last();
    expect(session.options.tools.map((t) => t.id)).toContain('handover');
    await expect(session.tool('handover', { role: 'orchestrator', instruction: 'x' })).resolves.toMatchObject({ isError: true });
  });
});

describe('decisions', () => {
  it('are stored, announced and shown in the thread', async () => {
    const { session, store, ws, seen, services } = await orchestrated();
    await session.tool('decide', { decision: 'Split API and UI', reason: 'They can run at once' });
    expect(await store.listDecisions(ws)).toEqual([expect.objectContaining({ seq: 1, decision: 'Split API and UI' })]);
    expect(seen.some((event) => event.type === 'decision.added')).toBe(true);
    expect((await services.posts.list(ws)).at(-1)).toMatchObject({ kind: 'decision', decision: 'Split API and UI', reason: 'They can run at once' });
  });
});

describe('the task board', () => {
  it('lists every task with its agent by name', async () => {
    const { session, endTurn } = await orchestrated();
    await session.tool('delegate', { role: 'reviewer', title: 'Review', instruction: 'Review it' });
    await endTurn();
    const result = await session.tool('task_board', {});
    expect(JSON.parse(result.text)).toEqual({ tasks: [{ id: 't1', title: 'Review', role: 'reviewer', status: 'running', agent: 'Reviewer', usage: expect.stringMatching(/^cost \$0\.00 · 0 calls/) }] });
  });
});

describe('memory', () => {
  it('starts the orchestrator fresh after a turn whose context grew too big, with the board and decisions up front', async () => {
    const { session, endTurn, backend, services, ws, store, orchestrator } = await orchestrated();
    session.emit({ type: 'session', sessionId: 's-orch' });
    await session.tool('decide', { decision: 'Review first', reason: 'Cheap' });
    await session.tool('delegate', { role: 'reviewer', title: 'Review', instruction: 'Review it' });
    await endTurn(session, { usage: usage(200_000) });
    expect((await store.getWorkspace(ws))!.agents[0]!.sessionId).toBeUndefined();
    const sub = backend.sessions.find((s) => s.options.tools.some((t) => t.id === 'report_back'))!;
    await sub.tool('report_back', { summary: 'Fine' });
    await endTurn(sub);
    const fresh = backend.last();
    expect(fresh).not.toBe(session);
    expect(fresh.resumedFrom).toBeUndefined();
    const message = fresh.received[0]!;
    expect(message).toMatch(/^<drums-workspace>/);
    expect(message).toContain('<drums-briefing>');
    expect(message).toContain('t1 [done] Review');
    expect(message).toContain('Review first: Cheap');
    expect(message).toMatch(/<drums-task-update id="t1" status="done" title="Review" usage="[^"]+">\nFine\n<\/drums-task-update>$/);
    expect((await services.workspaces.state(ws)).workspace.agents.find((a) => a.id === orchestrator.id)?.status).toBe('running');
  });

  it('keeps the session while the context is small', async () => {
    const { session, endTurn, store, ws } = await orchestrated();
    session.emit({ type: 'session', sessionId: 's-orch' });
    await endTurn(session, { usage: usage(1000) });
    expect((await store.getWorkspace(ws))!.agents[0]!.sessionId).toBe('s-orch');
  });
});

describe('formatBriefing', () => {
  it('says when there is nothing yet', () => {
    expect(formatBriefing([], [], (id) => id)).toContain('tasks:\n    none yet\n  recent decisions:\n    none yet');
  });

  it('marks a running task whose agent waits on the user', () => {
    const task = { id: 't1', title: 'Review', role: 'review-buddy', status: 'running', agent: 'a2', by: 'a1', instruction: 'x', createdAt: '' } as unknown as Parameters<typeof formatBriefing>[0][number];
    expect(formatBriefing([task], [], () => 'Buddy', (t) => t.id === 't1')).toContain('- t1 [running] Review (review-buddy, by Buddy, waits on the user)');
    expect(formatBriefing([task], [], () => 'Buddy')).not.toContain('waits on the user');
  });
});
