import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HubEvent, ReviewShelf, WorkspaceState, type DomainEvent } from '@drums/protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { main, type RunningDrums } from '../../main.js';
import { fakeBackend } from '../../testing/fake-backend.js';
import { createKeywordRolePicker } from '../../testing/keyword-role-picker.js';
import { toHubEvent } from '../hub-stream.js';

/** The shelf through the real HTTP layer and the real file store; only the model is fake. */
let dir: string;
let drums: RunningDrums;
const fake = fakeBackend();

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'drums-shelf-'));
  mkdirSync(join(dir, 'web'));
  writeFileSync(join(dir, 'web', 'index.html'), '<title>drums</title>');
  drums = await main({ port: 0, webRoot: join(dir, 'web'), home: join(dir, 'home'), workspacesRoot: join(dir, 'ws'), agentBackend: fake.backend, rolePicker: createKeywordRolePicker() });
});

afterAll(async () => {
  await drums.stop();
  rmSync(dir, { recursive: true, force: true });
});

const get = (path: string, init?: RequestInit) => fetch(new URL(path, drums.url), init);
const post = (path: string, body: unknown) => get(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const shelf = async () => ReviewShelf.parse(await (await get('/api/review-shelf')).json());

async function workspaceWithArtifact(goal: string) {
  const created = WorkspaceState.parse(await (await post('/api/workspaces', { goal })).json());
  const session = fake.sessions.at(-1)!;
  const create = session.options.tools.find((t) => t.id === 'artifact_create')!;
  await create.call({ title: 'Scope', html: '<p>a</p>', note: 'first cut' });
  return created.workspace.id;
}

describe('review shelf routes', () => {
  it('lists what waits, and a seen mark takes it off, kept on disk', async () => {
    const ws = await workspaceWithArtifact('Plan the trip');
    expect((await shelf()).filter((entry) => entry.workspace === ws)).toMatchObject([{ artifact: 'a1', version: 1, title: 'Scope', note: 'first cut', workspaceName: expect.any(String) }]);

    const seen = await post(`/api/workspaces/${ws}/artifacts/a1/seen`, { version: 1 });
    expect(seen.status).toBe(204);
    expect((await shelf()).filter((entry) => entry.workspace === ws)).toEqual([]);
    expect(JSON.parse(readFileSync(join(dir, 'ws', ws, '.drums', 'seen.json'), 'utf8'))).toMatchObject([{ artifact: 'a1', version: 1 }]);

    // Lower marks change nothing.
    expect((await post(`/api/workspaces/${ws}/artifacts/a1/seen`, { version: 1 })).status).toBe(204);
  });

  it('refuses a version that does not exist, an unknown artifact and a bad body', async () => {
    const ws = await workspaceWithArtifact('Plan the party');
    expect((await post(`/api/workspaces/${ws}/artifacts/a1/seen`, { version: 2 })).status).toBe(400);
    expect((await post(`/api/workspaces/${ws}/artifacts/a9/seen`, { version: 1 })).status).toBe(404);
    expect((await post(`/api/workspaces/${ws}/artifacts/a1/seen`, { version: 0 })).status).toBe(400);
  });
});

describe('hub stream', () => {
  const artifact = { id: 'a1', title: 'Scope', kind: 'html', createdAt: '2026-01-01T00:00:00.000Z', renderer: 'html', versions: [{ version: 1, by: 'scoper', note: 'n', at: '2026-01-01T00:00:01.000Z' }] };

  it('carries a summary of a new version, seen marks and that a workspace changed', () => {
    const version = toHubEvent({ type: 'artifact.version', workspace: 'w1', artifact, version: 1 } as DomainEvent);
    expect(version).toEqual({ type: 'artifact.version', workspace: 'w1', artifact: 'a1', title: 'Scope', version: 1, by: 'scoper', note: 'n', at: '2026-01-01T00:00:01.000Z' });
    expect(HubEvent.parse(version)).toEqual(version);
    expect(toHubEvent({ type: 'artifact.seen', workspace: 'w1', artifact: 'a1', version: 1 })).toEqual({ type: 'artifact.seen', workspace: 'w1', artifact: 'a1', version: 1 });
    expect(toHubEvent({ type: 'agent.status', workspace: 'w1', agent: 'scoper', status: 'running' })).toEqual({ type: 'workspaces.changed', workspace: 'w1' });
    expect(toHubEvent({ type: 'agent.reopened', workspace: 'w1', agent: { id: 'scoper', role: 'scoper', name: 'Scoper', status: 'idle' } })).toEqual({ type: 'workspaces.changed', workspace: 'w1' });
    expect(toHubEvent({ type: 'workspace.changed', workspace: 'w1', change: 'archived' })).toEqual({ type: 'workspaces.changed', workspace: 'w1' });
    expect(toHubEvent({ type: 'post.drafting', workspace: 'w1', agent: 'scoper', draftId: 'd', text: 'x' })).toBeUndefined();
  });
});
