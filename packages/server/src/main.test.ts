import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BlockSwitches, HealthResponse, MAX_MESSAGE_BODY_BYTES, PromptAnatomy, Retrospective, RoleOptions, RolePrompt, RolePromptList, ToldTurns, VersionResponse, WorkspaceList, WorkspaceMetrics, WorkspaceState } from '@drums/protocol';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { main, type RunningDrums } from './main.js';
import { fakeBackend } from './testing/fake-backend.js';
import { createKeywordRolePicker } from './testing/keyword-role-picker.js';

let dir: string;
let webRoot: string;
let drums: RunningDrums;
const fake = fakeBackend();

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'drums-main-'));
  webRoot = join(dir, 'web');
  mkdirSync(join(webRoot, 'assets'), { recursive: true });
  writeFileSync(join(webRoot, 'index.html'), '<title>drums</title>');
  writeFileSync(join(webRoot, 'assets', 'a.js'), 'export {};');
  writeFileSync(join(webRoot, 'manifest.webmanifest'), '{}');
  drums = await main({ port: 0, webRoot, home: join(dir, 'home'), workspacesRoot: join(dir, 'ws'), agentBackend: fake.backend, rolePicker: createKeywordRolePicker() });
});

afterAll(async () => {
  await drums.stop();
  rmSync(dir, { recursive: true, force: true });
});

const get = (path: string, init?: RequestInit) => fetch(new URL(path, drums.url), init);
const send = (method: string, path: string, body: unknown) =>
  get(path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

async function createWorkspace(goal = 'Scope checkout') {
  const response = await send('POST', '/api/workspaces', { goal });
  expect(response.status).toBe(201);
  const state = WorkspaceState.parse(await response.json());
  return { ws: state.workspace.id, agent: state.workspace.agents[0]!.id, session: fake.sessions.at(-1)! };
}

const tool = (session: (typeof fake.sessions)[number], id: string, args: unknown) =>
  session.options.tools.find((t) => t.id === id)!.call(args);

const answers = [{ name: 'q', label: 'Q', value: 'Stripe' }];

describe('main', () => {
  it('binds to loopback by default', () => {
    expect(new URL(drums.url).hostname).toBe('127.0.0.1');
  });

  it('serves the web manifest with its own content type, which Safari may need to install the app', async () => {
    const response = await get('/manifest.webmanifest');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/manifest+json');
  });

  it('serves the health route with the registries wired in', async () => {
    const response = await get('/api/health');
    expect(response.status).toBe(200);
    const body = HealthResponse.parse(await response.json());
    expect(body.roles).toEqual(['scoper', 'researcher', 'designer', 'architect', 'coder', 'reviewer', 'review-buddy', 'orchestrator']);
    expect(body.artifactKinds).toEqual(['html', 'branch-map']);
    expect(body.tools).toContain('artifact_update');
  });

  it('serves a workspace\'s metrics, with the turns it recorded, and 404 for an unknown one', async () => {
    const { ws, session } = await createWorkspace('Measure me');
    session.emit({ type: 'turn.ended', outcome: 'success', usage: { costUsd: 0.2, inputTokens: 5, outputTokens: 1, cacheReadTokens: 0, cacheCreationTokens: 0, durationMs: 9, numTurns: 1 } });
    await settle();
    const response = await get(`/api/workspaces/${ws}/metrics`);
    expect(response.status).toBe(200);
    const metrics = WorkspaceMetrics.parse(await response.json());
    expect(metrics.usage).toMatchObject({ costUsd: 0.2, turns: 1 });
    expect(metrics.tasks.total).toBe(0);
    expect((await get('/api/workspaces/nope/metrics')).status).toBe(404);
  });

  it('changes the autonomy and budget of a workspace, and removes the budget with null', async () => {
    const { ws } = await createWorkspace('Tune me');
    expect(await (await send('PATCH', `/api/workspaces/${ws}`, { autonomy: 3, budget: { costUsd: 5 } })).json()).toMatchObject({ autonomy: 3, budget: { costUsd: 5 } });
    expect(await (await send('PATCH', `/api/workspaces/${ws}`, { budget: null })).json()).not.toHaveProperty('budget');
    expect((await send('PATCH', `/api/workspaces/${ws}`, { autonomy: 7 })).status).toBe(400);
  });

  it('creates, edits, deletes and resets strategies', async () => {
    const list = await (await get('/api/strategies')).json();
    expect(list.map((s: { id: string }) => s.id)).toEqual(['lean-build', 'deep-technical', 'explore']);
    const body = { name: 'Quick fix', whenToUse: 'Small bugs', playbook: 'Fix fast.', settings: { autonomy: 3, reviews: 'end', taskSize: 'S' } };
    const created = await send('POST', '/api/strategies', body);
    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({ id: 'quick-fix', current: 1 });
    expect(await (await send('PUT', '/api/strategies/quick-fix', { ...body, playbook: 'Fix faster.' })).json()).toMatchObject({ current: 2 });
    expect(await (await get('/api/strategies/quick-fix/versions/1')).json()).toMatchObject({ playbook: 'Fix fast.' });
    expect((await send('PUT', '/api/strategies/quick-fix', { ...body, settings: { autonomy: 9 } })).status).toBe(400);
    expect((await get('/api/strategies/quick-fix', { method: 'DELETE' })).status).toBe(204);
    expect((await (await get('/api/strategies')).json()).map((s: { id: string }) => s.id)).not.toContain('quick-fix');
    expect((await get('/api/strategies/lean-build', { method: 'DELETE' })).status).toBe(409);
    expect((await send('POST', '/api/strategies/lean-build/reset', {})).status).toBe(200);
    expect(await (await get('/api/strategies/default')).json()).toMatchObject({ hidden: true });
    expect((await get('/api/strategies/nope')).status).toBe(404);
    expect((await get('/api/strategies/suggest')).status).toBe(404);
  });

  it('opens an orchestrated workspace by name, and begins it with the first message', async () => {
    const created = await send('POST', '/api/workspaces', { title: 'Paging', mode: 'orchestrated' });
    expect(created.status).toBe(201);
    const { workspace } = WorkspaceState.parse(await created.json());
    expect(workspace).toMatchObject({ title: 'Paging', goal: '', agents: [], strategy: { id: 'lean-build' } });
    expect((await send('POST', `/api/workspaces/${workspace.id}/begin`, { goal: ' ' })).status).toBe(400);
    const begun = await send('POST', `/api/workspaces/${workspace.id}/begin`, { goal: 'Ship paging' });
    expect(begun.status).toBe(201);
    expect(await begun.json()).toMatchObject({ role: 'orchestrator' });
    expect(WorkspaceState.parse(await (await get(`/api/workspaces/${workspace.id}`)).json()).workspace.goal).toBe('Ship paging');
    expect((await send('POST', `/api/workspaces/${workspace.id}/begin`, { goal: 'Again' })).status).toBe(400);
  });

  it('serves the retrospective of an orchestrated workspace, and refuses a peer one', async () => {
    const created = await send('POST', '/api/workspaces', { goal: 'Look back on me', mode: 'orchestrated', strategy: 'lean-build' });
    const { workspace } = WorkspaceState.parse(await created.json());
    const response = await get(`/api/workspaces/${workspace.id}/retrospective`);
    expect(response.status).toBe(200);
    expect(Retrospective.parse(await response.json())).toMatchObject({ strategy: { id: 'lean-build', version: 0 }, vsIntent: { autonomy: 3 } });
    const { ws } = await createWorkspace('Peer');
    expect((await get(`/api/workspaces/${ws}/retrospective`)).status).toBe(409);
    expect((await send('POST', `/api/workspaces/${workspace.id}/retrospective`, {})).status).toBe(202);
    expect((await send('POST', `/api/workspaces/${ws}/retrospective`, {})).status).toBe(409);
  });

  it('lists, saves and resets role prompts', async () => {
    const list = RolePromptList.parse(await (await get('/api/roles')).json());
    expect(list.find((role) => role.id === 'reviewer')).toMatchObject({ version: 0, shared: expect.stringContaining('artifact contract') });
    const saved = RolePrompt.parse(await (await send('PUT', '/api/roles/reviewer', { approach: 'Review hard.' })).json());
    expect(saved).toMatchObject({ version: 1, approach: 'Review hard.' });
    expect(await (await get('/api/roles/reviewer/versions')).json()).toEqual([{ version: 1, savedAt: expect.any(String) }]);
    expect(await (await get('/api/roles/reviewer/versions/1')).json()).toEqual({ version: 1, approach: 'Review hard.' });
    expect((await send('PUT', '/api/roles/reviewer', { approach: '  ' })).status).toBe(400);
    expect((await get('/api/roles/nobody')).status).toBe(404);
    const reset = RolePrompt.parse(await (await send('POST', '/api/roles/reviewer/reset', {})).json());
    expect(reset.version).toBe(0);
  });

  it('serves what each role gets, with the model rules sent only for a model-aware preview', async () => {
    const coder = PromptAnatomy.parse(await (await get('/api/roles/coder/anatomy')).json());
    expect(coder.modelAware).toBe(true);
    const rules = coder.parts.find((part) => part.id === 'model-rules');
    expect(rules?.items?.map((item) => item.id)).toEqual(['model-rules:reading', 'model-rules:building', 'model-rules:tag-example', 'model-rules:role']);
    const plain = PromptAnatomy.parse(await (await get('/api/roles/coder/anatomy?modelAware=false')).json());
    expect(plain.parts.find((part) => part.id === 'model-rules')?.sent).toBe(false);
    const architect = PromptAnatomy.parse(await (await get('/api/roles/architect/anatomy')).json());
    expect(architect.parts.map((part) => part.id)).toContain('shared:reading-the-model');
    const orchestrator = PromptAnatomy.parse(await (await get('/api/roles/orchestrator/anatomy')).json());
    expect(orchestrator.parts.find((part) => part.id === 'model-rules')?.items?.map((item) => item.id)).toEqual(['model-rules:role']);
    expect((await get('/api/roles/coder/anatomy?modelAware=maybe')).status).toBe(400);
    expect((await get('/api/roles/nobody/anatomy')).status).toBe(404);
  });

  it('serves what an agent was told, and switches blocks per workspace', async () => {
    const { ws, agent } = await createWorkspace('Tell me');
    const told = ToldTurns.parse(await (await get(`/api/workspaces/${ws}/agents/${agent}/told`)).json());
    expect(told.turns.map((turn) => turn.kind)).toEqual(['start', 'message']);
    expect(told.turns[1]!.parts.find((part) => part.id === 'overview:goal')).toMatchObject({ switchable: false, sent: true });
    expect(told.turns[1]!.parts.find((part) => part.id === 'user')).toMatchObject({ text: 'Tell me' });
    expect((await get(`/api/workspaces/${ws}/agents/nobody/told`)).status).toBe(404);
    expect((await get('/api/workspaces/nowhere/agents/nobody/told')).status).toBe(404);

    expect(BlockSwitches.parse(await (await get(`/api/workspaces/${ws}/switches`)).json())).toEqual({ off: [] });
    const off = await send('PUT', `/api/workspaces/${ws}/switches`, { id: 'overview:posts', on: false });
    expect(BlockSwitches.parse(await off.json())).toEqual({ off: ['overview:posts'] });
    expect((await send('PUT', `/api/workspaces/${ws}/switches`, { id: 'overview:goal', on: false })).status).toBe(400);
    expect((await send('PUT', `/api/workspaces/${ws}/switches`, { id: 'approach', on: false })).status).toBe(400);
    expect((await send('PUT', `/api/workspaces/${ws}/switches`, { id: 'overview:posts' })).status).toBe(400);
    expect((await send('PUT', '/api/workspaces/nowhere/switches', { id: 'overview:posts', on: false })).status).toBe(404);
    expect((await get('/api/workspaces/nowhere/switches')).status).toBe(404);
  });

  it('creates, edits and deletes a custom role, live and again after a restart', async () => {
    const options = RoleOptions.parse(await (await get('/api/roles/options')).json());
    expect(options.tools.find((t) => t.id === 'post')?.description).toMatch(/^Post a note/);
    expect(options).toMatchObject({ access: ['tools-only', 'shell-and-files'], artifactKinds: ['html', 'branch-map'] });
    const body = { name: 'Tech Writer', summary: 'Writes the docs.', approach: 'You write docs.', tools: ['post', 'artifact_create'], defaultTaskKind: 'research' };
    const created = await send('POST', '/api/roles', body);
    expect(created.status).toBe(201);
    expect(RolePrompt.parse(await created.json())).toMatchObject({ id: 'tech-writer', builtIn: false, version: 0, approach: 'You write docs.', definition: { name: 'Tech Writer', tools: ['post', 'artifact_create'] } });
    expect(HealthResponse.parse(await (await get('/api/health')).json()).roles).toContain('tech-writer');
    expect((await send('POST', '/api/roles', body)).status).toBe(409);
    expect((await send('POST', '/api/roles', { ...body, id: 'coder' })).status).toBe(409);
    expect((await send('POST', '/api/roles', { ...body, name: 'X', tools: ['nope'] })).status).toBe(400);
    expect((await send('POST', '/api/roles', { ...body, name: 'Y', orchestrates: true })).status).toBe(400);

    const edited = await send('PUT', '/api/roles/tech-writer/definition', { name: 'Docs', summary: 'Docs.', tools: ['post'], needsRepo: true });
    expect(RolePrompt.parse(await edited.json())).toMatchObject({ name: 'Docs', approach: 'You write docs.', definition: { tools: ['post'], needsRepo: true } });
    expect((await get('/api/roles/coder', { method: 'DELETE' })).status).toBe(400);
    expect((await send('POST', '/api/roles/tech-writer/definition/reset', {})).status).toBe(400);

    const again = await main({ port: 0, webRoot, home: join(dir, 'home'), workspacesRoot: join(dir, 'ws2'), agentBackend: fake.backend, rolePicker: createKeywordRolePicker() });
    try {
      const reloaded = RolePromptList.parse(await (await fetch(new URL('/api/roles', again.url))).json());
      expect(reloaded.find((role) => role.id === 'tech-writer')).toMatchObject({ name: 'Docs', approach: 'You write docs.', builtIn: false });
    } finally {
      await again.stop();
    }

    expect((await get('/api/roles/tech-writer', { method: 'DELETE' })).status).toBe(204);
    expect(RolePromptList.parse(await (await get('/api/roles')).json()).map((role) => role.id)).not.toContain('tech-writer');
    expect((await get('/api/roles/tech-writer')).status).toBe(404);
  });

  it('edits a built-in role as an override, starts agents with it, keeps it after a restart and resets it', async () => {
    const scoper = RolePromptList.parse(await (await get('/api/roles')).json()).find((role) => role.id === 'scoper')!;
    expect(scoper).toMatchObject({ builtIn: true, overridden: false });
    const tools = [...scoper.definition.tools, 'impact'];
    const edited = await send('PUT', '/api/roles/scoper/definition', { ...scoper.definition, name: 'Scoper+', tools });
    expect(edited.status).toBe(200);
    expect(RolePrompt.parse(await edited.json())).toMatchObject({ name: 'Scoper+', overridden: true, definition: { tools } });
    const { session } = await createWorkspace('Scope the export');
    expect(session.options.tools.map((t) => t.id)).toContain('impact');

    const orchestrator = RolePromptList.parse(await (await get('/api/roles')).json()).find((role) => role.id === 'orchestrator')!;
    expect(orchestrator.lockedTools).toContain('delegate');
    expect((await send('PUT', '/api/roles/orchestrator/definition', { ...orchestrator.definition, tools: ['post'] })).status).toBe(400);

    const again = await main({ port: 0, webRoot, home: join(dir, 'home'), workspacesRoot: join(dir, 'ws3'), agentBackend: fake.backend, rolePicker: createKeywordRolePicker() });
    try {
      const reloaded = RolePromptList.parse(await (await fetch(new URL('/api/roles', again.url))).json());
      expect(reloaded.find((role) => role.id === 'scoper')).toMatchObject({ name: 'Scoper+', overridden: true, definition: { tools } });
    } finally {
      await again.stop();
    }

    const reset = RolePrompt.parse(await (await send('POST', '/api/roles/scoper/definition/reset', {})).json());
    expect(reset).toMatchObject({ name: 'Scoper', overridden: false, definition: scoper.definition });
    expect((await send('POST', '/api/roles/nobody/definition/reset', {})).status).toBe(404);
  });

  it('offers no dictation or reading aloud without speech servers, and guards them like the rest of the API', async () => {
    expect(await (await get('/api/speech')).json()).toEqual({ transcribe: false, speak: false });
    const audio = { method: 'POST', headers: { 'content-type': 'audio/mp4' }, body: new Uint8Array([1]) };
    expect((await get('/api/speech/transcribe', audio)).status).toBe(503);
    expect((await get('/api/speech/transcribe', { ...audio, headers: { ...audio.headers, origin: 'https://evil.example' } })).status).toBe(403);
    const text = { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'Hello.' }) };
    expect((await get('/api/speech/speak', text)).status).toBe(503);
    expect((await get('/api/speech/speak', { ...text, headers: { ...text.headers, origin: 'https://evil.example' } })).status).toBe(403);
  });

  it('answers unknown API paths with a 404, not the web app', async () => {
    expect((await get('/api/nope')).status).toBe(404);
  });

  it('serves the web app, its assets and falls back to index.html', async () => {
    expect(await (await get('/')).text()).toContain('drums');
    expect(await (await get('/assets/a.js')).text()).toContain('export');
    expect(await (await get('/some/page')).text()).toContain('drums');
  });

  it('forbids frames from navigating away, on the page that embeds them', async () => {
    expect((await get('/')).headers.get('content-security-policy')).toBe(`frame-src ${new URL(drums.url).origin}/map/`);
  });

  it('refuses a port that is taken', async () => {
    const { port } = new URL(drums.url);
    await expect(main({ port: Number(port), webRoot, home: join(dir, 'home'), workspacesRoot: join(dir, 'ws') })).rejects.toThrow('EADDRINUSE');
  });
});

describe('the API from request to agent and back', () => {
  beforeEach(() => settle());

  it('creates a workspace and starts a Scoper on the goal', async () => {
    const { ws, session } = await createWorkspace('Scope search');
    expect(session.received).toHaveLength(1);
    expect(session.received[0]?.endsWith('\n\nScope search')).toBe(true);
    const list = WorkspaceList.parse(await (await get('/api/workspaces')).json());
    expect(list.find((w) => w.id === ws)?.status).toBe('running');
  });

  it('runs the whole M1 loop: artifact, answer, Send, next version', async () => {
    const { ws, agent, session } = await createWorkspace();
    await tool(session, 'artifact_create', { title: 'Scope', html: '<select name="q"></select>', note: 'first' });
    await tool(session, 'request_input', { reason: 'Pick one' });
    session.emit({ type: 'turn.ended', outcome: 'success' });
    await settle();

    const state = WorkspaceState.parse(await (await get(`/api/workspaces/${ws}`)).json());
    expect(state.workspace.agents[0]?.status).toBe('input');
    expect(state.artifacts[0]?.renderer).toBe('html');

    const saved = await send('PUT', `/api/workspaces/${ws}/artifacts/a1/answers`, { version: 1, answers });
    expect(saved.status).toBe(200);
    const sent = await send('POST', `/api/workspaces/${ws}/send`, { overall: 'Small' });
    expect(await sent.json()).toEqual({ recipients: [agent], held: [] });
    expect(session.received.at(-1)).toContain('<answer name="q" label="Q">Stripe</answer>');
    expect(session.received.at(-1)).toContain('<overall>Small</overall>');

    await tool(session, 'artifact_update', { id: 'a1', base_version: 1, html: '<p class="chg">Stripe</p>', note: 'second' });
    session.emit({ type: 'turn.ended', outcome: 'success' });
    await settle();

    const v2 = VersionResponse.parse(await (await get(`/api/workspaces/${ws}/artifacts/a1/versions/2`)).json());
    expect(v2.content).toContain('Stripe');
    expect(v2.version.note).toBe('second');
    const v1 = VersionResponse.parse(await (await get(`/api/workspaces/${ws}/artifacts/a1/versions/1`)).json());
    expect(v1.answers).toEqual(answers);
  });

  it('holds Send and messages while the agent runs, cancels one, and sends the rest on stop and send now', async () => {
    const { ws, agent, session } = await createWorkspace();
    await tool(session, 'artifact_create', { title: 'S', html: '<p>x</p>', note: 'n' });
    await send('PUT', `/api/workspaces/${ws}/artifacts/a1/answers`, { version: 1, answers });
    const sent = await send('POST', `/api/workspaces/${ws}/send`, {});
    expect(sent.status).toBe(200);
    expect(await sent.json()).toEqual({ recipients: [agent], held: [agent] });
    const message = await send('POST', `/api/workspaces/${ws}/agents/${agent}/messages`, { text: 'cancelled-note' });
    expect(message.status).toBe(202);
    expect(await message.json()).toEqual({ held: true });
    const { held } = WorkspaceState.parse(await (await get(`/api/workspaces/${ws}`)).json());
    expect(held).toMatchObject([{ agent, kind: 'feedback' }, { agent, kind: 'message', text: 'cancelled-note' }]);

    expect((await get(`/api/workspaces/${ws}/held/${held[1]!.id}`, { method: 'DELETE' })).status).toBe(204);
    expect((await get(`/api/workspaces/${ws}/held/${held[1]!.id}`, { method: 'DELETE' })).status).toBe(404);
    expect((await get(`/api/workspaces/${ws}/agents/${agent}/send-now`, { method: 'POST' })).status).toBe(204);
    session.emit({ type: 'turn.ended', outcome: 'error', error: 'aborted' });
    await settle();
    expect(session.received.at(-1)).toContain('<drums-feedback artifact="a1"');
    expect(session.received.join('\n')).not.toContain('cancelled-note');
    expect(WorkspaceState.parse(await (await get(`/api/workspaces/${ws}`)).json()).held).toEqual([]);
  });

  it('refuses a message body over the limit by its length, without reading it', async () => {
    const { ws, agent } = await createWorkspace();
    const status = await new Promise<number | undefined>((resolve, reject) => {
      const url = new URL(`/api/workspaces/${ws}/agents/${agent}/messages`, drums.url);
      const headers = { 'content-type': 'application/json', 'content-length': MAX_MESSAGE_BODY_BYTES + 1 };
      const req = request(url, { method: 'POST', headers }, (response) => {
        resolve(response.statusCode);
        response.resume();
        req.destroy();
      });
      req.on('error', reject);
      req.flushHeaders();
    });
    expect(status).toBe(413);
  });

  it('stops an agent', async () => {
    const { ws, agent } = await createWorkspace();
    expect((await get(`/api/workspaces/${ws}/agents/${agent}/stop`, { method: 'POST' })).status).toBe(204);
    await settle();
    const state = WorkspaceState.parse(await (await get(`/api/workspaces/${ws}`)).json());
    expect(state.workspace.agents[0]?.status).toBe('idle');
  });

  it('streams domain events for the workspace only', async () => {
    const { ws, session } = await createWorkspace();
    const other = await createWorkspace('Another');
    const abort = new AbortController();
    const response = await get(`/api/workspaces/${ws}/stream`, { signal: abort.signal });
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let text = '';
    const readUntil = async (needle: string) => {
      while (!text.includes(needle)) text += decoder.decode((await reader.read()).value);
    };
    await readUntil('ready');
    await tool(other.session, 'post', { title: 'elsewhere', message: 'm' });
    await tool(session, 'post', { title: 'here', message: 'm' });
    await readUntil('here');
    abort.abort();
    expect(text).toContain('"post.created"');
    expect(text).not.toContain('elsewhere');
  });
});

describe('the API refuses', () => {
  it('bad bodies', async () => {
    expect((await send('POST', '/api/workspaces', { goal: '  ' })).status).toBe(400);
    expect((await send('POST', '/api/workspaces', {})).status).toBe(400);
    expect((await get('/api/workspaces', { method: 'POST', body: 'not json' })).status).toBe(400);
    expect((await send('POST', '/api/workspaces', { goal: 'x', agents: [] })).status).toBe(400);
    expect((await send('POST', '/api/workspaces', { goal: 'x', agents: [{ role: 'wizard', instruction: 'x' }] })).status).toBe(400);
    expect((await send('POST', '/api/workspaces', { goal: 'x', agents: [{ role: 'coder', instruction: 'x' }] })).status).toBe(400);
  });

  it('bad ids and unknown things', async () => {
    expect((await get('/api/workspaces/nope')).status).toBe(404);
    expect((await get('/api/workspaces/..%2F..%2Fetc')).status).toBe(400);
    const { ws } = await createWorkspace();
    expect((await get(`/api/workspaces/${ws}/artifacts/a9/versions/1`)).status).toBe(404);
    expect((await get(`/api/workspaces/${ws}/artifacts/a1/versions/x`)).status).toBe(400);
  });

  it('other origins and rebound hosts', async () => {
    const hostile = await get('/api/workspaces', { method: 'POST', headers: { origin: 'https://evil.example' }, body: '{"goal":"x"}' });
    expect(hostile.status).toBe(403);
    const sandboxed = await get('/api/workspaces', { headers: { origin: 'null' } });
    expect(sandboxed.status).toBe(403);
    const own = await get('/api/workspaces', { headers: { origin: drums.url.slice(0, -1) } });
    expect(own.status).toBe(200);
  });
});
