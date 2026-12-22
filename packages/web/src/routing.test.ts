import type { Artifact, OneOffSession, WorkspaceState, WorkspaceSummary } from '@drums/protocol';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, getActivePinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App.vue';
import { useArtifacts } from './stores/artifacts';
import { useHubTabs } from './stores/hub-tabs';
import { useUi } from './stores/ui';
import { useWorkspaces } from './stores/workspaces';

/** The hash routes of tab 1 and the session tabs, through the whole app (a8 S7). */

const at = '2026-01-01T10:00:00.000Z';
const a1: Artifact = { id: 'a1', title: 'Scope', kind: 'doc', renderer: 'html', createdAt: at, versions: [{ version: 1, by: 'ag', note: '', at }] };
const state = (id: string): WorkspaceState => ({
  workspace: { id, goal: 'Goal', createdAt: at, agents: [{ id: 'ag', role: 'scoper', name: 'Scoper', status: 'idle' }], repos: [], permissions: [], nudges: {}, handoversInARow: 0 },
  posts: [],
  steps: [],
  artifacts: [a1],
  answers: [],
  tasks: [],
  held: [],
});
const list: WorkspaceSummary[] = [
  { id: 'w1', goal: 'One', status: 'idle' },
  { id: 'w2', goal: 'Two', status: 'idle' },
];
const cost = { costUsd: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, turns: 0 };
const s1: OneOffSession = { id: 's1', folder: '/code/s1', claudeSessionId: 'c1', title: 'Session', status: 'running', open: true, cost, createdAt: at, lastActiveAt: at };

class FakeEventSource {
  onmessage?: (message: { data: string }) => void;
  addEventListener() {}
  close() {}
}

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
let gets: string[];

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  setActivePinia(createPinia());
  gets = [];
  vi.stubGlobal('EventSource', FakeEventSource);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, init?: RequestInit) => {
      if (!init?.method || init.method === 'GET') gets.push(path);
      if (path === '/api/workspaces') return json(list);
      const ws = /^\/api\/workspaces\/([^/]+)$/.exec(path)?.[1];
      if (ws) return json(state(ws));
      if (path === '/api/sessions') return json([s1]);
      if (path === '/api/sessions/s1') return json({ session: s1, log: [] });
      if (path === '/api/review-shelf' || path === '/api/folders' || path === '/api/projects' || path === '/api/roles' || path === '/api/strategies') return json([]);
      return new Response(JSON.stringify({ error: 'no' }), { status: 404 });
    }),
  );
  window.location.hash = '';
});
afterEach(() => {
  useHubTabs().stop();
  vi.unstubAllGlobals();
  window.location.hash = '';
});

/** Like a page load on `hash`: the stores start the way `main.ts` starts them. */
const load = async (hash: string) => {
  window.location.hash = hash;
  const app = mount(App, { attachTo: document.body, global: { plugins: [getActivePinia()!] } });
  useUi().page = hash.startsWith('#/w/') ? 'workspace' : hash.startsWith('#/settings') ? 'settings' : 'mission';
  await useWorkspaces().boot();
  useHubTabs().start();
  await flushPromises();
  return app;
};

/** A step through the address bar, back or forward: the hash changes and `hashchange` fires. */
const go = async (hash: string) => {
  window.location.hash = hash;
  window.dispatchEvent(new HashChangeEvent('hashchange'));
  await flushPromises();
};

const opens = (id: string) => gets.filter((path) => path === `/api/workspaces/${id}`).length;

describe('routing', () => {
  it('goes back and forth between Mission Control, a workspace and a session tab, keeping tab 1 underneath', async () => {
    const app = await load('#/');
    const ui = useUi();
    const tabs = useHubTabs();
    expect(ui.page).toBe('mission');

    await go('#/w/w1');
    expect(ui.page).toBe('workspace');
    expect(useWorkspaces().currentId).toBe('w1');
    const loaded = opens('w1');

    await go('#/s/s1');
    expect(tabs.active).toBe('s1');
    // Tab 1 stays as it was, underneath.
    expect(ui.page).toBe('workspace');
    expect(tabs.tabs[0]!.route).toBe('#/w/w1');

    // Back: to the workspace, without loading it again.
    await go('#/w/w1');
    expect(tabs.active).toBe('mission-control');
    expect(opens('w1')).toBe(loaded);

    // Back again: Mission Control; the workspace stays open behind it.
    await go('#/');
    expect(ui.page).toBe('mission');
    expect(useWorkspaces().currentId).toBe('w1');

    // Forward twice: the workspace, then the session tab.
    await go('#/w/w1');
    expect(ui.page).toBe('workspace');
    await go('#/s/s1');
    expect(tabs.active).toBe('s1');
    app.unmount();
  });

  it('opens the artifact a /a/ hash names, and leaves only the workspace in the hash', async () => {
    const app = await load('#/');
    await go('#/w/w1/a/a1');
    expect(useWorkspaces().currentId).toBe('w1');
    expect(useArtifacts().currentId).toBe('a1');
    expect(window.location.hash).toBe('#/w/w1');
    expect(useHubTabs().tabs[0]!.route).toBe('#/w/w1');

    // Closed, then away to a session tab and back: it stays closed.
    useArtifacts().close();
    await go('#/s/s1');
    useHubTabs().switchTo('mission-control');
    await go(window.location.hash);
    expect(window.location.hash).toBe('#/w/w1');
    expect(useArtifacts().currentId).toBeUndefined();
    app.unmount();
  });

  it('leaves Settings back to Mission Control when opened from there, even with a workspace open behind it', async () => {
    const app = await load('#/w/w1');
    await go('#/');
    await go('#/settings/roles');
    expect(useUi().page).toBe('settings');
    await app.get('[aria-label="Back"]').trigger('click');
    await go(window.location.hash);
    expect(window.location.hash).toBe('#/');
    expect(useUi().page).toBe('mission');
    app.unmount();
  });

  it('leaves Settings back to the workspace it was opened from', async () => {
    const app = await load('#/w/w2');
    await go('#/settings/roles');
    expect(useUi().page).toBe('settings');
    await app.get('[aria-label="Back"]').trigger('click');
    await go(window.location.hash);
    expect(window.location.hash).toBe('#/w/w2');
    expect(useUi().page).toBe('workspace');
    expect(useWorkspaces().currentId).toBe('w2');
    app.unmount();
  });

  it('on a cold load of a session tab, makes tab 1 Mission Control', async () => {
    const app = await load('#/s/s1');
    const tabs = useHubTabs();
    expect(tabs.active).toBe('s1');
    expect(tabs.tabs[0]!.route).toBe('#/');
    expect(useUi().page).toBe('mission');
    app.unmount();
  });

  it('keeps a session tab on top when a workspace opens behind it', async () => {
    const app = await load('#/s/s1');
    await useWorkspaces().open('w1');
    await flushPromises();
    expect(window.location.hash).toBe('#/s/s1');
    expect(useHubTabs().active).toBe('s1');
    app.unmount();
  });
});
