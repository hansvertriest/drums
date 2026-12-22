import type { Artifact, OneOffSession, ShelfEntry, WorkspaceState } from '@drums/protocol';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useMarkSeenOnOpen } from '../../composables/useMarkSeenOnOpen';
import { useArtifacts } from '../../stores/artifacts';
import { useHubTabs } from '../../stores/hub-tabs';
import { useReviewShelf } from '../../stores/review-shelf';
import { useUi } from '../../stores/ui';
import { useWorkspaces } from '../../stores/workspaces';
import MissionControl from './MissionControl.vue';

const at = '2026-01-01T10:00:00.000Z';
const entry = (workspace: string, artifact: string, version: number, note = 'Ready to read'): ShelfEntry => ({
  workspace,
  workspaceName: `Workspace ${workspace}`,
  artifact,
  title: `Plan ${artifact}`,
  version,
  by: 'ag',
  byName: 'Scoper 1',
  note,
  at,
});
const closed: OneOffSession = {
  id: 's1',
  folder: '/code/drums',
  claudeSessionId: 'c1',
  title: 'Fix the flaky test',
  status: 'exited',
  open: false,
  cost: { costUsd: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, turns: 0 },
  createdAt: at,
  lastActiveAt: at,
};
const state = (id: string): WorkspaceState => ({
  workspace: { id, goal: '', createdAt: at, agents: [], repos: [], permissions: [], nudges: {}, handoversInARow: 0 },
  posts: [],
  steps: [],
  artifacts: [],
  answers: [],
  tasks: [],
  held: [],
});

class FakeEventSource {
  addEventListener() {}
  close() {}
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
let calls: string[];
let createFails: boolean;

beforeEach(() => {
  setActivePinia(createPinia());
  localStorage.clear();
  window.location.hash = '#/';
  calls = [];
  createFails = false;
  vi.stubGlobal('EventSource', FakeEventSource);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      calls.push(`${method} ${path}${init?.body ? ` ${String(init.body)}` : ''}`);
      if (path === '/api/projects') return json([{ name: 'api', base: 'main', branches: ['main'] }, { name: 'web', base: 'dev', branches: ['dev'] }]);
      if (path === '/api/workspaces' && method === 'POST') return createFails ? json({ error: 'No room for another workspace.' }, 409) : json(state('w9'));
      if (path === '/api/workspaces') return json([{ id: 'w9', goal: '', title: 'New', status: 'idle' }]);
      if (path === '/api/workspaces/w9') return json(state('w9'));
      if (path === '/api/workspaces/w9/begin') return json({ id: 'or', role: 'orchestrator', name: 'Orchestrator', status: 'running' });
      if (path.endsWith('/seen')) return new Response(null, { status: 204 });
      if (path === '/api/sessions/s1' && method === 'PATCH') return json({ ...closed, open: true });
      throw new Error(`Unexpected ${method} ${path}`);
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

const view = async () => {
  const wrapper = mount(MissionControl, { attachTo: document.body });
  await flushPromises();
  return wrapper;
};

describe('Mission Control', () => {
  it('has a phone header with the drawer button', async () => {
    const mc = await view();
    await mc.get('header .menu[aria-label="Workspaces"]').trigger('click');
    expect(useUi().drawerOpen).toBe(true);
    mc.unmount();
  });

  describe('the review shelf', () => {
    it('says when nothing waits', async () => {
      const mc = await view();
      expect(mc.get('.shelf').text()).toContain('Nothing waiting for review');
      mc.unmount();
    });

    it('shows each version waiting, opens it, and marks it seen', async () => {
      useReviewShelf().entries = [entry('w1', 'a1', 3), entry('w2', 'a7', 1)];
      const mc = await view();
      const first = mc.findAll('.entry')[0]!;
      expect(first.text()).toContain('Plan a1');
      expect(first.text()).toContain('v3');
      expect(first.text()).toContain('Workspace w1');
      expect(first.text()).toContain('Scoper 1');
      expect(first.text()).toContain('Ready to read');
      await first.get('button.open').trigger('click');
      expect(window.location.hash).toBe('#/w/w1/a/a1');
      await mc.findAll('.entry')[1]!.get('button.seen').trigger('click');
      await flushPromises();
      expect(calls).toContain(`POST /api/workspaces/w2/artifacts/a7/seen ${JSON.stringify({ version: 1 })}`);
      expect(mc.findAll('.entry')).toHaveLength(1);
      mc.unmount();
    });
  });

  describe('the workspaces', () => {
    it('says when there are none', async () => {
      const mc = await view();
      expect(mc.get('.workspaces').text()).toContain('No workspace yet');
      mc.unmount();
    });

    it('lists the live ones with status, needs-you, cost and a dot for the shelf, and opens one', async () => {
      useWorkspaces().workspaces = [
        { id: 'w1', goal: 'Scope checkout', status: 'review', needsYou: 2, costUsd: 1.5 },
        { id: 'w2', goal: 'Old', status: 'idle', archived: true },
        { id: 'w3', goal: 'Build login', title: 'Login', status: 'running' },
      ];
      useReviewShelf().entries = [entry('w1', 'a1', 1)];
      const mc = await view();
      const rows = mc.findAll('.workspaces .row');
      expect(rows.map((row) => row.get('strong').text())).toEqual(['Login', 'Scope checkout']);
      expect(rows[0]!.text()).toContain('Build login');
      expect(rows[0]!.find('.waiting').exists()).toBe(false);
      expect(rows[1]!.text()).toContain('2 needs you');
      expect(rows[1]!.text()).toContain('$1.50');
      expect(rows[1]!.find('.waiting').exists()).toBe(true);
      await rows[1]!.trigger('click');
      expect(window.location.hash).toBe('#/w/w1');
      mc.unmount();
    });

    it('lists closed sessions to reopen', async () => {
      useHubTabs().sessions = [closed];
      const mc = await view();
      await mc.get('.row.session').trigger('click');
      await flushPromises();
      expect(calls).toContain(`PATCH /api/sessions/s1 ${JSON.stringify({ open: true })}`);
      expect(window.location.hash).toBe('#/s/s1');
      mc.unmount();
    });
  });

  describe('the launch bar', () => {
    it('preselects the last repo used, launches on the goal, and opens the new workspace', async () => {
      localStorage.setItem('drums.launch.repo', 'web');
      const mc = await view();
      expect((mc.get('select').element as HTMLSelectElement).value).toBe('web');
      expect(mc.get('button[type="submit"]').attributes('disabled')).toBeDefined();
      await mc.get('input.goal').setValue('Add a dark mode');
      await mc.get('form').trigger('submit');
      await flushPromises();
      expect(calls).toContain(`POST /api/workspaces ${JSON.stringify({ title: 'Add a dark mode', repos: [{ name: 'web', base: 'dev' }], mode: 'orchestrated', strategy: 'lean-build' })}`);
      expect(calls).toContain(`POST /api/workspaces/w9/begin ${JSON.stringify({ goal: 'Add a dark mode' })}`);
      expect(window.location.hash).toBe('#/w/w9');
      expect((mc.get('input.goal').element as HTMLInputElement).value).toBe('');
      mc.unmount();
    });

    it('shows a failure inline and keeps the goal', async () => {
      createFails = true;
      const mc = await view();
      await mc.get('select').setValue('');
      await mc.get('input.goal').setValue('Add a dark mode');
      await mc.get('form').trigger('submit');
      await flushPromises();
      expect(mc.get('.launch .error').text()).toContain('No room for another workspace.');
      expect((mc.get('input.goal').element as HTMLInputElement).value).toBe('Add a dark mode');
      expect(window.location.hash).toBe('#/');
      mc.unmount();
    });
  });
});

describe('opening an artifact (rule r3)', () => {
  const artifact = (id: string, versions: number[]): Artifact => ({
    id,
    title: id,
    kind: 'doc',
    renderer: 'html',
    createdAt: at,
    versions: versions.map((version) => ({ version, by: 'ag', note: '', at })),
  });

  it('marks its latest version seen while a workspace is the page, and not an older version', async () => {
    const ui = useUi();
    const workspaces = useWorkspaces();
    const artifacts = useArtifacts();
    const shelf = useReviewShelf();
    workspaces.currentId = 'w1';
    artifacts.load([artifact('a1', [1, 2]), artifact('a2', [1])]);
    shelf.entries = [entry('w1', 'a1', 2), entry('w1', 'a2', 1)];
    ui.page = 'mission';
    useMarkSeenOnOpen();

    artifacts.open('a1', 1);
    ui.page = 'workspace';
    await flushPromises();
    expect(shelf.entryFor('w1', 'a1')).toBeDefined();

    artifacts.open('a1');
    await flushPromises();
    expect(shelf.entryFor('w1', 'a1')).toBeUndefined();
    expect(calls).toContain(`POST /api/workspaces/w1/artifacts/a1/seen ${JSON.stringify({ version: 2 })}`);
    expect(shelf.entryFor('w1', 'a2')).toBeDefined();
  });
});
