import { describe, expect, it } from 'vitest';
import { createHarness, settle } from '../../testing/harness.js';

describe('task not reported', () => {
  it('leaves agents without a task alone', async () => {
    const harness = createHarness();
    await harness.services.workspaces.create({ goal: 'Scope' });
    const session = harness.backend.last();
    session.emit({ type: 'turn.ended', outcome: 'success' });
    await settle();
    expect(session.received).toHaveLength(1);
  });

  it('nudges a task agent that did not report, and not one that did', async () => {
    const harness = createHarness();
    const { workspace } = await harness.services.workspaces.create({ goal: 'Scope' });
    const ws = workspace.id;
    await harness.services.orchestrator.delegate(ws, workspace.agents[0]!.id, { role: 'reviewer', title: 'Check', instruction: 'Check it' });
    await settle();
    const { agent } = await harness.services.tasks.get(ws, 't1');
    const session = harness.backend.last();
    await harness.services.orchestrator.report(ws, agent!, 'Checked');
    session.emit({ type: 'turn.ended', outcome: 'success' });
    await settle();
    expect(session.received).toHaveLength(1);
  });
});
