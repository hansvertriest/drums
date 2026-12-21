import { describe, expect, it } from 'vitest';
import { createHarness } from '../testing/harness.js';

const setup = async () => {
  const harness = createHarness();
  const state = await harness.services.workspaces.create({ goal: 'Scope it' });
  const ws = state.workspace.id;
  const agent = state.workspace.agents[0]!;
  const create = (title: string) => harness.services.artifacts.create(ws, agent.id, { title, content: '<p>a</p>', note: `${title} first` });
  const update = (id: string, baseVersion: number) => harness.services.artifacts.update(ws, agent.id, { id, baseVersion, content: `<p>${baseVersion}</p>`, note: `v${baseVersion + 1}` });
  const feedback = (artifact: string, version: number) =>
    harness.store.appendPost(ws, { kind: 'feedback', agent: agent.id, at: new Date().toISOString(), items: [{ artifact, title: 't', version, answers: [] }] });
  const shelf = () => harness.services.reviewShelf.list();
  return { ...harness, ws, agent, create, update, feedback, shelf };
};

describe('review shelf', () => {
  it('lists the latest version of each artifact an agent posted, newest first, with who and what', async () => {
    const { create, update, shelf, ws, agent } = await setup();
    await create('Scope');
    await create('Design');
    await update('a1', 1);
    const entries = await shelf();
    expect(entries.map((entry) => [entry.artifact, entry.version])).toEqual([
      ['a1', 2],
      ['a2', 1],
    ]);
    expect(entries[0]).toMatchObject({ workspace: ws, workspaceName: 'Scope it', title: 'Scope', by: agent.id, byName: agent.name, byRole: agent.role, note: 'v2' });
  });

  it('leaves out what was seen, until a newer version comes', async () => {
    const { create, update, shelf, ws, services, seen } = await setup();
    await create('Scope');
    expect(await services.reviewShelf.markSeen(ws, 'a1', 1)).toBe(true);
    expect(seen.filter((event) => event.type === 'artifact.seen')).toEqual([{ type: 'artifact.seen', workspace: ws, artifact: 'a1', version: 1 }]);
    expect(await shelf()).toEqual([]);
    await update('a1', 1);
    expect((await shelf()).map((entry) => entry.version)).toEqual([2]);
  });

  it('only raises a seen mark, and never past the latest version', async () => {
    const { create, update, shelf, ws, services, seen, store } = await setup();
    await create('Scope');
    await update('a1', 1);
    await services.reviewShelf.markSeen(ws, 'a1', 2);
    expect(await services.reviewShelf.markSeen(ws, 'a1', 1)).toBe(false);
    expect((await store.listSeen(ws)).map((mark) => mark.version)).toEqual([2]);
    expect(seen.filter((event) => event.type === 'artifact.seen')).toHaveLength(1);
    await expect(services.reviewShelf.markSeen(ws, 'a1', 3)).rejects.toThrow('no version 3');
    await expect(services.reviewShelf.markSeen(ws, 'a9', 1)).rejects.toThrow('No artifact a9');
    expect(await shelf()).toEqual([]);
  });

  it('leaves out archived artifacts and archived workspaces', async () => {
    const { create, shelf, ws, services, store } = await setup();
    await create('Scope');
    await create('Design');
    await services.artifacts.setArchived(ws, 'a1', true);
    expect((await shelf()).map((entry) => entry.artifact)).toEqual(['a2']);
    await store.updateWorkspace(ws, (workspace) => ({ ...workspace, archivedAt: new Date().toISOString() }));
    expect(await shelf()).toEqual([]);
  });

  it('leaves out what the user answered, on that version or a later one', async () => {
    const { create, update, feedback, shelf } = await setup();
    await create('Scope');
    await create('Design');
    await create('Plan');
    await feedback('a1', 1);
    await update('a2', 1);
    await feedback('a2', 1);
    await feedback('a3', 5);
    expect((await shelf()).map((entry) => [entry.artifact, entry.version])).toEqual([['a2', 2]]);
  });

  it('walks every workspace', async () => {
    const { create, shelf, services, agent } = await setup();
    await create('Scope');
    const other = (await services.workspaces.create({ goal: 'Other' })).workspace;
    await services.artifacts.create(other.id, other.agents[0]?.id ?? agent.id, { title: 'Elsewhere', content: '<p>b</p>', note: 'n' });
    expect((await shelf()).map((entry) => entry.workspaceName)).toEqual(['Other', 'Scope it']);
  });
});
