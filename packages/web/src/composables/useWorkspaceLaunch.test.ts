import type { WorkspaceState } from '@drums/protocol';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useWorkspaces } from '../stores/workspaces';
import { titleFromGoal, useWorkspaceLaunch } from './useWorkspaceLaunch';

const at = '2026-01-01T10:00:00.000Z';
const state = (id: string): WorkspaceState => ({
  workspace: { id, goal: '', createdAt: at, agents: [], repos: [], permissions: [], nudges: {}, handoversInARow: 0 },
  posts: [],
  steps: [],
  artifacts: [],
  answers: [],
  tasks: [],
  held: [],
});
const orchestrator = { id: 'or', role: 'orchestrator', name: 'Orchestrator', status: 'running' as const };

class FakeEventSource {
  addEventListener() {}
  close() {}
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
/** Each call, as `METHOD path body`. */
let calls: string[];
let beginFails: boolean;
let openFails: boolean;

beforeEach(() => {
  setActivePinia(createPinia());
  calls = [];
  beginFails = false;
  openFails = false;
  vi.stubGlobal('EventSource', FakeEventSource);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      calls.push(`${method} ${path}${init?.body ? ` ${String(init.body)}` : ''}`);
      if (path === '/api/workspaces' && method === 'POST') return json(state('w9'));
      if (path === '/api/workspaces') return json([{ id: 'w9', goal: '', title: 'x', status: 'idle' }]);
      if (path === '/api/workspaces/w9/begin') return beginFails ? json({ error: 'The orchestrator would not start.' }, 500) : json(orchestrator);
      if (path === '/api/workspaces/w9') return openFails ? json({ error: 'Busy.' }, 503) : json(state('w9'));
      throw new Error(`Unexpected ${method} ${path}`);
    }),
  );
  window.location.hash = '';
});
afterEach(() => vi.unstubAllGlobals());

describe('workspace-launch', () => {
  it('creates an orchestrated workspace on the default strategy, named from the goal, then opens and begins it', async () => {
    const { launch } = useWorkspaceLaunch();
    const result = await launch({ goal: 'Add a dark mode\nwith a toggle', repos: [{ name: 'api', base: 'main' }] });
    expect(result).toEqual({ id: 'w9' });
    const writes = calls.filter((call) => call.startsWith('POST'));
    expect(writes).toEqual([
      `POST /api/workspaces ${JSON.stringify({ title: 'Add a dark mode', repos: [{ name: 'api', base: 'main' }], mode: 'orchestrated', strategy: 'lean-build' })}`,
      `POST /api/workspaces/w9/begin ${JSON.stringify({ goal: 'Add a dark mode\nwith a toggle' })}`,
    ]);
    // Opened before it began: the begin goes to the open workspace.
    expect(calls.indexOf('GET /api/workspaces/w9')).toBeLessThan(calls.findIndex((call) => call.includes('/begin')));
    expect(useWorkspaces().currentId).toBe('w9');
  });

  it('keeps the workspace when begin fails, and returns the error', async () => {
    beginFails = true;
    const { launch, launching } = useWorkspaceLaunch();
    const result = await launch({ goal: 'Ship it' });
    expect(result.id).toBe('w9');
    expect(result.error?.message).toContain('would not start');
    expect(launching.value).toBe(false);
    expect(calls.some((call) => call.startsWith('DELETE'))).toBe(false);
  });

  it('returns the id when opening fails after the create, so a retry makes no second workspace', async () => {
    openFails = true;
    const { launch } = useWorkspaceLaunch();
    const result = await launch({ goal: 'Ship it' });
    expect(result.id).toBe('w9');
    expect(result.error).toBeDefined();
    expect(calls.filter((call) => call.startsWith('POST /api/workspaces '))).toHaveLength(1);
    expect(calls.some((call) => call.includes('/begin'))).toBe(false);
  });

  it('without a goal, only creates: the dialog names it and it waits for its first message', async () => {
    const { launch } = useWorkspaceLaunch();
    expect(await launch({ title: 'Onboarding', orchestrated: false, branch: ' fix/x ' })).toEqual({ id: 'w9' });
    expect(calls.filter((call) => call.startsWith('POST'))).toEqual([`POST /api/workspaces ${JSON.stringify({ title: 'Onboarding', repos: [], branch: 'fix/x' })}`]);
  });

  it('asks for a name or goal before calling the server', async () => {
    const { launch } = useWorkspaceLaunch();
    expect((await launch({ goal: '  ' })).error).toBeDefined();
    expect(calls).toEqual([]);
  });
});

describe('a title from a goal', () => {
  it('takes the first line, cut at a word', () => {
    expect(titleFromGoal('  Fix login\nmore detail')).toBe('Fix login');
    const long = 'Make the checkout page work on phones and tablets without the sidebar jumping around';
    const title = titleFromGoal(long);
    expect(title.endsWith('…')).toBe(true);
    expect(title.length).toBeLessThanOrEqual(61);
    expect(long.startsWith(title.slice(0, -1))).toBe(true);
  });
});
