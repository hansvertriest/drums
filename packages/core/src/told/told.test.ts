import { describe, expect, it } from 'vitest';
import { createHarness, settle } from '../testing/harness.js';
import { formatOverview, overviewParts } from '../overview/overview.js';
import type { CodeModel } from '../ports/code-model.js';

const MODEL: CodeModel = {
  mechanisms: [{ kind: 'mechanic', id: 'paging', responsibility: 'Cut lists into pages.', dependsOn: [], home: 'src/p.ts#Pager', symbols: [], files: [], implementations: [], uses: [], undeclared: [], unused: [] }],
  entities: [],
  warnings: [],
};

const setup = async () => {
  const harness = createHarness();
  const { workspace } = await harness.services.workspaces.create({ goal: 'Add paging', repos: [{ name: 'api', base: 'main' }] });
  const ws = workspace.id;
  const agent = workspace.agents[0]!;
  const session = harness.backend.last();
  const told = async (id = agent.id) => (await harness.services.told.list(ws, id)).turns;
  const endTurn = async () => {
    session.emit({ type: 'turn.ended', outcome: 'success' });
    await settle();
  };
  return { ...harness, ws, agent, session, told, endTurn };
};

describe('what an agent was told', () => {
  it('records the start of the session and the first message, in labelled parts', async () => {
    const { told, session } = await setup();
    const [start, first] = await told();
    expect(start).toMatchObject({ seq: 1, kind: 'start' });
    const startIds = start!.parts.map((part) => part.id);
    expect(startIds[0]).toBe('approach');
    expect(startIds).toContain('shared:working-together');
    expect(startIds.some((id) => id.startsWith('tool:'))).toBe(true);
    expect(start!.parts.every((part) => part.switchable === undefined)).toBe(true);

    expect(first).toMatchObject({ seq: 2, kind: 'message' });
    const byId = Object.fromEntries(first!.parts.map((part) => [part.id, part]));
    expect(byId['overview:goal']).toMatchObject({ kind: 'overview', text: '  goal: Add paging', sent: true, switchable: false });
    expect(byId['overview:repos']).toMatchObject({ kind: 'overview', switchable: true });
    expect(byId['user']).toMatchObject({ kind: 'user', text: 'Add paging' });
    // Every part the agent got is in the text it got, and the tokens count them.
    for (const part of first!.parts) expect(session.received[0]).toContain(part.text);
    expect(first!.approxTokens).toBe(first!.parts.reduce((sum, part) => sum + part.approxTokens, 0));
  });

  it('records a message from the user with its focus as a wrapper, and a nudge by its check', async () => {
    const { told, services, ws, agent, endTurn, code } = await setup();
    await endTurn();
    await services.agents.send(ws, agent.id, 'And now the tests');
    expect((await told()).at(-1)!.parts).toEqual([expect.objectContaining({ id: 'user', kind: 'user', text: 'And now the tests', sent: true })]);

    code.state.uncommitted.add(`/workspaces/${ws}/api`);
    await endTurn();
    const nudge = (await told()).at(-1)!;
    expect(nudge.kind).toBe('nudge');
    expect(nudge.parts).toEqual([expect.objectContaining({ id: 'nudge:uncommitted-changes', kind: 'nudge', switchable: true, sent: true })]);
  });

  it('keeps only the latest turns of an agent, numbering on', async () => {
    const { told, services, ws, agent, endTurn } = await setup();
    for (let i = 0; i < 32; i++) {
      await endTurn();
      await services.agents.send(ws, agent.id, `Message ${i}`);
    }
    const turns = await told();
    // The 30 latest, and the start with the system prompt before them.
    expect(turns).toHaveLength(31);
    expect(turns[0]).toMatchObject({ seq: 1, kind: 'start' });
    expect(turns[1]).toMatchObject({ seq: 5, kind: 'message' });
    expect(turns.at(-1)).toMatchObject({ seq: 34 });
  });

  it('records feedback under its block in the anatomy', async () => {
    const { told, services, ws, agent, endTurn } = await setup();
    await endTurn();
    await services.feedback.send(ws, { overall: 'Looks good', to: agent.id });
    await settle();
    expect((await told()).at(-1)!.parts).toEqual([expect.objectContaining({ id: 'message:drums-feedback', kind: 'wrapper', sent: true })]);
  });

  it('refuses an agent that is not in the workspace', async () => {
    const { services, ws } = await setup();
    await expect(services.told.list(ws, 'nobody')).rejects.toThrow(/No agent/);
    await expect(services.told.list('nowhere', 'nobody')).rejects.toThrow(/No workspace/);
  });
});

describe('per-workspace switches', () => {
  it('leaves a switched-off overview section and model rules out of the next overview, recorded as not sent', async () => {
    const { told, services, ws, store } = await setup();
    expect(await services.blockSwitches.set(ws, 'overview:repos', false)).toEqual({ off: ['overview:repos'] });
    const second = await services.agents.start(ws, 'coder', 'Write the tests');
    const message = (await told(second.id)).find((turn) => turn.kind === 'message')!;
    const repos = message.parts.find((part) => part.id === 'overview:repos')!;
    expect(repos).toMatchObject({ sent: false, switchable: true });
    expect(repos.text).toContain('repos (each a folder here)');
    expect(message.approxTokens).toBe(message.parts.filter((part) => part.sent).reduce((sum, part) => sum + part.approxTokens, 0));

    expect(await services.blockSwitches.set(ws, 'overview:repos', true)).toEqual({ off: [] });
    expect(await store.getWorkspace(ws)).not.toHaveProperty('blocksOff');
  });

  it('builds the overview without the sections and rule blocks that are off', () => {
    const data = {
      goal: 'Add paging',
      agents: [],
      artifacts: [],
      posts: [],
      code: { branch: 'drums/x', repos: [{ name: 'api', base: 'main', files: 1, additions: 2, deletions: 0, model: MODEL }] },
      modelRules: [
        { id: 'model-rules:reading', title: 'Reading', source: '', rules: ['Read first.'] },
        { id: 'model-rules:building', title: 'Building', source: '', rules: ['Build well.'] },
      ],
    };
    expect(formatOverview(data)).toContain('  working in the model:\n    - Read first.\n    - Build well.');
    const off = overviewParts(data, new Set(['model-rules:reading', 'overview:repos', 'overview:goal']));
    expect(off.text).toContain('  working in the model:\n    - Build well.');
    expect(off.text).not.toContain('Read first.');
    expect(off.text).not.toContain('repos (each');
    // The goal can't be switched off, whatever the workspace says.
    expect(off.text).toContain('goal: Add paging');
    expect(off.parts.filter((part) => !part.sent).map((part) => part.id)).toEqual(['overview:repos', 'model-rules:reading']);
  });

  it('does not nudge for a check that is switched off', async () => {
    const { services, ws, code, endTurn, session, told } = await setup();
    await services.blockSwitches.set(ws, 'nudge:uncommitted-changes', false);
    code.state.uncommitted.add(`/workspaces/${ws}/api`);
    await endTurn();
    expect(session.received).toHaveLength(1);
    expect((await told()).map((turn) => turn.kind)).toEqual(['start', 'message']);
  });

  it('refuses ids that are not switchable, and unknown workspaces', async () => {
    const { services, ws } = await setup();
    for (const id of ['overview:goal', 'overview:you', 'overview:branch']) await expect(services.blockSwitches.set(ws, id, false)).rejects.toThrow(/can't be switched off/);
    for (const id of ['approach', 'tool:post', 'message:drums-focus', 'overview:nonsense']) await expect(services.blockSwitches.set(ws, id, false)).rejects.toThrow(/not a block that can be switched/);
    await expect(services.blockSwitches.set('nowhere', 'overview:posts', false)).rejects.toThrow(/No workspace/);
    expect(await services.blockSwitches.get(ws)).toEqual({ off: [] });
  });
});
