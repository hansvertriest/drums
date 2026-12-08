import { describe, expect, it } from 'vitest';
import { createHarness, settle } from '../testing/harness.js';
import { textDiff } from './text-diff.js';

const RETRO = '<h1>Retrospective</h1><select name="proposal-p1"><option>apply</option><option selected>skip</option></select>';

const setup = async () => {
  const harness = createHarness();
  const { workspace } = await harness.services.workspaces.create({ goal: 'Ship paging', mode: 'orchestrated', strategy: 'lean-build' });
  const ws = workspace.id;
  const orchestrator = workspace.agents[0]!;
  const session = harness.backend.last();
  await session.tool('artifact_create', { title: 'Retrospective: paging', html: RETRO, note: 'The retro' });
  session.emit({ type: 'turn.ended', outcome: 'success' });
  await settle();
  const proposals = harness.services.proposals;
  /** The user's answers on the retrospective, pending until `send`. */
  const answer = (values: Record<string, string>) =>
    harness.services.feedback.saveAnswers(ws, 'a1', 1, Object.entries(values).map(([name, value]) => ({ name, label: name, value })));
  const send = async () => {
    await harness.services.feedback.send(ws, {});
    await settle();
  };
  return { ...harness, ws, orchestrator, session, proposals, answer, send };
};

describe('proposals from a retrospective', () => {
  it('records a proposal with its diff and control, and changes nothing yet', async () => {
    const { proposals, ws, orchestrator, services } = await setup();
    const { proposal, diff, control } = await proposals.propose(ws, orchestrator.id, {
      target: { kind: 'strategy', id: 'lean-build' },
      settings: { taskSize: 'S' },
      reason: 'Tasks ran long',
    });
    expect(proposal).toMatchObject({ id: 'p1', status: 'proposed', base: 0 });
    expect(control).toBe('proposal-p1');
    expect(diff).toBe('settings.taskSize: "M" → "S"');
    expect((await services.strategies.get('lean-build')).current).toBe(0);
  });

  it('applies nothing without a sent answer, whatever the agent does', async () => {
    const { proposals, ws, orchestrator, answer, services } = await setup();
    await proposals.propose(ws, orchestrator.id, { target: { kind: 'strategy', id: 'lean-build' }, text: 'New playbook', reason: 'r' });
    expect(await proposals.apply(ws)).toEqual({ applied: [], skipped: [], stale: [], waiting: ['p1'] });
    await answer({ 'proposal-p1': 'apply' });
    expect((await proposals.apply(ws)).waiting).toEqual(['p1']);
    expect((await services.strategies.get('lean-build')).current).toBe(0);
  });

  it('applies exactly the proposals sent as apply, each as one new version with its source, and skips the rest', async () => {
    const { proposals, ws, orchestrator, answer, send, services } = await setup();
    await proposals.propose(ws, orchestrator.id, { target: { kind: 'strategy', id: 'lean-build' }, text: 'Leaner still', reason: 'r' });
    await proposals.propose(ws, orchestrator.id, { target: { kind: 'role', id: 'coder' }, text: 'Code less, test more.', reason: 'r' });
    await answer({ 'proposal-p1': 'apply', 'proposal-p2': 'skip' });
    await send();
    const outcome = await proposals.apply(ws);
    expect(outcome).toEqual({ applied: [{ id: 'p1', result: 'lean-build v1' }], skipped: ['p2'], stale: [], waiting: [] });
    const lean = await services.strategies.get('lean-build');
    expect(lean.current).toBe(1);
    expect(lean.versions.at(-1)).toMatchObject({ playbook: 'Leaner still', source: 'retrospective of Ship paging', settings: { taskSize: 'M' } });
    expect((await services.rolePrompts.get('coder')).version).toBe(0);
    expect((await proposals.list(ws)).map((p) => [p.id, p.status])).toEqual([
      ['p1', 'applied'],
      ['p2', 'skipped'],
    ]);
    // Once done, applying again changes nothing.
    expect(await proposals.apply(ws)).toEqual({ applied: [], skipped: [], stale: [], waiting: [] });
    expect((await services.strategies.get('lean-build')).current).toBe(1);
  });

  it('refuses a proposal whose target changed since, and says why', async () => {
    const { proposals, ws, orchestrator, answer, send, services } = await setup();
    await proposals.propose(ws, orchestrator.id, { target: { kind: 'role', id: 'coder' }, text: 'Mine', reason: 'r' });
    await services.rolePrompts.save('coder', 'Someone else edited it');
    await answer({ 'proposal-p1': 'apply' });
    await send();
    const outcome = await proposals.apply(ws);
    expect(outcome.stale).toEqual([{ id: 'p1', reason: expect.stringMatching(/target changed/) }]);
    expect((await services.rolePrompts.get('coder')).approach).toBe('Someone else edited it');
  });

  it('applies a role approach and a new strategy, with the source in their history', async () => {
    const { proposals, ws, orchestrator, answer, send, services } = await setup();
    await proposals.propose(ws, orchestrator.id, { target: { kind: 'role', id: 'reviewer' }, text: 'Review only the diff.', reason: 'r' });
    await proposals.propose(ws, orchestrator.id, {
      target: { kind: 'new-strategy' },
      name: 'Quick fix',
      whenToUse: 'One small bug',
      text: 'Fix it, test it, done.',
      settings: { autonomy: 3, reviews: 'end', taskSize: 'S' },
      reason: 'r',
    });
    await answer({ 'proposal-p1': 'apply', 'proposal-p2': 'apply' });
    await send();
    expect((await proposals.apply(ws)).applied).toEqual([
      { id: 'p1', result: 'reviewer v1' },
      { id: 'p2', result: 'quick-fix v1' },
    ]);
    expect(await services.rolePrompts.history('reviewer')).toEqual([{ version: 1, savedAt: expect.any(String), source: 'retrospective of Ship paging' }]);
    expect((await services.strategies.get('quick-fix')).versions[0]).toMatchObject({ source: 'retrospective of Ship paging' });
  });

  it('refuses incomplete proposals', async () => {
    const { proposals, ws, orchestrator } = await setup();
    await expect(proposals.propose(ws, orchestrator.id, { target: { kind: 'role', id: 'coder' }, reason: 'r' })).rejects.toThrow(/needs the new approach/);
    await expect(proposals.propose(ws, orchestrator.id, { target: { kind: 'new-strategy' }, name: 'X', whenToUse: 'Y', text: 'Z', reason: 'r' })).rejects.toThrow(/all its settings/);
    await expect(proposals.propose(ws, orchestrator.id, { target: { kind: 'strategy', id: 'nope' }, text: 'x', reason: 'r' })).rejects.toThrow(/No strategy nope/);
  });

  it('gives only the orchestrator the tools', async () => {
    const { session } = await setup();
    const ids = session.options.tools.map((t) => t.id);
    expect(ids).toEqual(expect.arrayContaining(['propose_change', 'apply_changes']));
    const result = await session.tool('propose_change', { target: { kind: 'role', id: 'coder' }, text: 'x', reason: 'r' });
    expect(JSON.parse(result.text)).toMatchObject({ proposal: 'p1', control: 'proposal-p1' });
  });
});

describe('textDiff', () => {
  it('marks removed and added lines', () => {
    expect(textDiff('a\nb\nc', 'a\nB\nc\nd')).toBe('  a\n- b\n+ B\n  c\n+ d');
  });
});
