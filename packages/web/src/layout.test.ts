import type { DomainEvent, WorkspaceState, WorkspaceSummary } from '@drums/protocol';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, getActivePinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App.vue';
import { useAgents } from './stores/agents';
import { useNews } from './stores/news';
import { useWorkspaces } from './stores/workspaces';

const at = '2026-01-01T10:00:00.000Z';
const summary: WorkspaceSummary = { id: 'w1', goal: 'Scope checkout', status: 'review' };
const state = (id: string): WorkspaceState => ({
  workspace: { id, goal: 'Goal', createdAt: at, agents: [{ id: 'ag', role: 'scoper', name: 'Scoper', status: 'idle' }], repos: [], permissions: [], nudges: {}, handoversInARow: 0 },
  posts: [],
  steps: [],
  artifacts: [],
  answers: [],
  tasks: [], held: [],
});

class FakeEventSource {
  static last: FakeEventSource;
  onmessage?: (message: { data: string }) => void;
  onerror?: () => void;
  private listeners = new Map<string, () => void>();
  constructor(readonly url: string) {
    FakeEventSource.last = this;
  }
  addEventListener(type: string, listener: () => void) {
    this.listeners.set(type, listener);
  }
  ready() {
    this.listeners.get('ready')?.();
  }
  close() {}
  event(event: DomainEvent) {
    this.onmessage?.({ data: JSON.stringify(event) });
  }
}

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
let list: WorkspaceSummary[];

beforeEach(() => {
  localStorage.clear();
  list = [summary];
  setActivePinia(createPinia());
  vi.stubGlobal('EventSource', FakeEventSource);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string) => {
      if (path === '/api/workspaces') return json(list);
      const id = /^\/api\/workspaces\/([^/]+)$/.exec(path)?.[1];
      return id ? json(state(id)) : new Response(JSON.stringify({ error: 'no' }), { status: 404 });
    }),
  );
  window.location.hash = '';
});
afterEach(() => vi.unstubAllGlobals());

const shell = () => mount(App, { attachTo: document.body, global: { plugins: [getActivePinia()!] } });

const withWorkspace = () => {
  const workspaces = useWorkspaces();
  workspaces.workspaces = [summary];
  workspaces.currentId = 'w1';
  useAgents().load([{ id: 'ag', role: 'scoper', name: 'Scoper', status: 'idle' }]);
  return shell();
};


describe('phones', () => {
  it('opens the drawer from the menu button and closes it on picking a workspace', async () => {
    const app = withWorkspace();
    await app.get('[aria-label="Workspaces"].menu').trigger('click');
    expect(app.get('aside').classes()).toContain('open');
    await app.get('aside .item').trigger('click');
    await flushPromises();
    expect(app.get('aside').classes()).not.toContain('open');
    app.unmount();
  });

  it('closes the drawer on a tap beside it', async () => {
    const app = withWorkspace();
    await app.get('[aria-label="Workspaces"].menu').trigger('click');
    await app.get('.scrim').trigger('click');
    expect(app.get('aside').classes()).not.toContain('open');
    app.unmount();
  });
});

describe('the menu button on phones', () => {
  it('shows a dot on the logo for news in another workspace', async () => {
    list = [summary, { id: 'w2', goal: 'Other', status: 'review', lastPost: 3 }];
    const workspaces = useWorkspaces();
    await workspaces.refreshList();
    await workspaces.open('w1');
    const app = shell();
    await flushPromises();
    expect(app.find('.menu .news').exists()).toBe(false);
    list = [summary, { id: 'w2', goal: 'Other', status: 'review', lastPost: 4 }];
    await workspaces.refreshList();
    await flushPromises();
    expect(app.find('.menu .news').exists()).toBe(true);
    app.unmount();
  });
});

describe('not reaching the server', () => {
  const lost = (app: ReturnType<typeof shell>) => app.text().includes("Can't reach drums");

  it('says so when the first load fails, and Try again recovers', async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const app = shell();
    await useWorkspaces().boot();
    await flushPromises();
    expect(lost(app)).toBe(true);
    await app.get('.lost button').trigger('click');
    await flushPromises();
    expect(lost(app)).toBe(false);
    expect(useWorkspaces().currentId).toBe('w1');
    app.unmount();
  });

  it('shows lines instead of the empty page while loading', async () => {
    let answer: (response: Response) => void = () => {};
    vi.mocked(fetch).mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    const app = shell();
    const booting = useWorkspaces().boot();
    await flushPromises();
    expect(app.find('.skeleton').exists()).toBe(true);
    expect(app.text()).not.toContain('No workspace yet');
    answer(json([]));
    await booting;
    await flushPromises();
    expect(app.find('.skeleton').exists()).toBe(false);
    expect(app.text()).toContain('No workspace yet');
    app.unmount();
  });

  it('says so only when the stream stays down, and clears when it is back', async () => {
    const workspaces = useWorkspaces();
    await workspaces.refreshList();
    await workspaces.open('w1');
    const app = shell();
    await flushPromises();
    vi.useFakeTimers();
    try {
      FakeEventSource.last.onerror?.();
      await vi.advanceTimersByTimeAsync(7000);
      expect(lost(app)).toBe(false);
      await vi.advanceTimersByTimeAsync(2000);
      expect(lost(app)).toBe(true);
      FakeEventSource.last.ready();
      await vi.advanceTimersByTimeAsync(0);
      expect(lost(app)).toBe(false);

      FakeEventSource.last.onerror?.();
      FakeEventSource.last.ready();
      await vi.advanceTimersByTimeAsync(9000);
      expect(lost(app)).toBe(false);
    } finally {
      vi.useRealTimers();
    }
    app.unmount();
  });
});

describe('the news dot on the strip', () => {
  const dots = (app: ReturnType<typeof shell>) => app.findAll('aside .news').length;
  const other: WorkspaceSummary = { id: 'w2', goal: 'Other', status: 'review', lastPost: 3 };

  it('shows nothing for what was already there, and shows what came since you looked', async () => {
    list = [{ ...summary, lastPost: 1 }, other];
    const workspaces = useWorkspaces();
    await workspaces.refreshList();
    await workspaces.open('w1');
    const app = shell();
    await flushPromises();
    expect(dots(app)).toBe(0);

    list = [{ ...summary, lastPost: 2 }, { ...other, lastPost: 4 }];
    await workspaces.refreshList();
    await flushPromises();
    expect(dots(app)).toBe(1);

    await workspaces.open('w2');
    await flushPromises();
    expect(dots(app)).toBe(0);
    app.unmount();
  });

  it('remembers what you saw across a reload', async () => {
    useNews().update([other], undefined);
    setActivePinia(createPinia());
    expect(useNews().hasNews({ ...other, lastPost: 3 })).toBe(false);
    expect(useNews().hasNews({ ...other, lastPost: 4 })).toBe(true);
  });

  it('survives a broken stored value', () => {
    localStorage.setItem('drums.seen', '{nope');
    setActivePinia(createPinia());
    expect(useNews().hasNews(other)).toBe(false);
  });
});
