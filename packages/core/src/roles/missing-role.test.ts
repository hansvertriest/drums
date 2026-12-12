import { describe, expect, it } from 'vitest';
import { createHarness, settle } from '../testing/harness.js';
import { createRoleRegistry } from './registry.js';

describe('an agent whose role is no longer registered', () => {
  /** A workspace whose agent was a `writer`, a custom role whose folder is gone since the server restarted. */
  const setup = async () => {
    const harness = createHarness();
    const { workspace } = await harness.services.workspaces.create({ goal: 'x', repos: [{ name: 'api', base: 'main' }] });
    const session = harness.backend.last();
    session.emit({ type: 'turn.ended', outcome: 'success' });
    await settle();
    await harness.store.updateWorkspace(workspace.id, (w) => ({ ...w, agents: w.agents.map((a) => ({ ...a, role: 'writer', promptVersion: 2 })) }));
    harness.services.agents.closeAll();
    return { ...harness, ws: workspace.id, agent: workspace.agents[0]!.id };
  };

  it('still gets code feedback routed and can be told to stop, with only post and request_input', async () => {
    const { services, backend, code, ws, agent } = await setup();
    expect(await services.feedback.codeRecipient(ws)).toBe(agent);
    code.state.pending.set(`/workspaces/${ws}/api`, { markdown: '- **a.ts:1**\n  Fix', comments: 1, marks: ['m1'] });
    await services.agents.restartSession(ws, agent);
    expect((await services.feedback.send(ws)).recipients).toEqual([agent]);
    const fresh = backend.last();
    expect(fresh.options.prompt).toContain('definition is gone');
    expect(fresh.options.tools.map((tool) => tool.id).sort()).toEqual(['post', 'request_input']);
    expect(fresh.received.at(-1)).toMatch(/^<drums-workspace>[\s\S]*Fix/);
  });

  it('does not break the overview for others, and is no target', async () => {
    const { services, ws } = await setup();
    await expect(services.agents.start(ws, 'coder', 'help')).resolves.toBeDefined();
    await expect(services.agents.start(ws, 'writer', 'help')).rejects.toThrow(/Unknown role: writer/);
  });

  it('is never listed', () => {
    const registry = createRoleRegistry();
    expect(registry.get('writer')).toMatchObject({ id: 'writer', name: 'writer', tools: ['post', 'request_input'] });
    expect(registry.has('writer')).toBe(false);
    expect(registry.list().some((role) => role.id === 'writer')).toBe(false);
  });
});
