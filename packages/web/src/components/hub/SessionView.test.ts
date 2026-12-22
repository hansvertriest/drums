import type { OneOffSession } from '@drums/protocol';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useHubTabs } from '../../stores/hub-tabs';
import SessionView from './SessionView.vue';
import TabBar from './TabBar.vue';

const at = '2026-01-01T10:00:00.000Z';
const cost = { costUsd: 0.42, inputTokens: 1000, outputTokens: 500, cacheReadTokens: 0, cacheCreationTokens: 0, turns: 1 };
const session = (rest: Partial<OneOffSession> = {}): OneOffSession => ({
  id: 's1',
  folder: '/code/drums',
  claudeSessionId: '00000000-0000-4000-8000-000000000001',
  title: 'Fix the build',
  status: 'running',
  open: true,
  cost,
  createdAt: at,
  lastActiveAt: at,
  ...rest,
});
const fetchMock = vi.fn();
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
let current: OneOffSession;

beforeEach(() => {
  setActivePinia(createPinia());
  current = session();
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (path: string, init?: RequestInit) => {
    if (path === '/api/sessions/s1' && init?.method === 'PATCH') return json({ ...current, ...JSON.parse(init.body as string) });
    return json({ error: 'no' }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

const view = async (s = current) => {
  const wrapper = mount(SessionView, { props: { session: s }, global: { stubs: { TerminalView: true } } });
  await flushPromises();
  return wrapper;
};
const lastBody = (path: string) => JSON.parse(fetchMock.mock.calls.filter(([p]) => p === path).at(-1)![1].body as string);

describe('a session tab', () => {
  it('shows its folder and cost in the header', async () => {
    const wrapper = await view();
    expect(wrapper.get('.folder').text()).toBe('/code/drums');
    expect(wrapper.get('.cost').text()).toBe('1.5k tokens · ≥ $0.42');
  });

  it('shows tokens alone until Claude Code reports dollars', async () => {
    const wrapper = await view(session({ cost: { ...cost, costUsd: 0 } }));
    expect(wrapper.get('.cost').text()).toBe('1.5k tokens');
  });

  it('counts an earlier conversation once: its cost is already in the total', async () => {
    const total = { costUsd: 1.5, inputTokens: 2000, outputTokens: 1000, cacheReadTokens: 0, cacheCreationTokens: 0, turns: 3 };
    const wrapper = await view(session({ cost: total, pastCost: { ...total, costUsd: 1, inputTokens: 1000, outputTokens: 500, turns: 1 } }));
    expect(wrapper.get('.cost').text()).toBe('3k tokens · ≥ $1.50');
  });

  it('renames from its title', async () => {
    const wrapper = await view();
    await wrapper.get('button.title').trigger('click');
    const input = wrapper.get('.title-input');
    await input.setValue('Build fix');
    await input.trigger('keydown', { key: 'Enter' });
    await flushPromises();
    expect(lastBody('/api/sessions/s1')).toEqual({ title: 'Build fix' });
  });
});

describe('the tab bar', () => {
  it('pins Mission Control first, shows each open session with its status, and closes one', async () => {
    const hub = useHubTabs();
    hub.sessions = [session({ status: 'error', error: 'No claude.' }), session({ id: 's2', title: 'Closed', open: false })];
    const bar = mount(TabBar);
    const tabs = bar.findAll('[role="tab"]');
    expect(tabs.map((tab) => tab.text())).toEqual(['◎Mission Control', 'Fix the build']);
    expect(bar.get('.tab.session .dot').classes()).toContain('st-failed');
    await bar.get('.tab.session .x').trigger('click');
    await flushPromises();
    expect(lastBody('/api/sessions/s1')).toEqual({ open: false });
    expect(bar.findAll('.tab.session')).toHaveLength(0);
    bar.unmount();
  });

  it('opens Recent sessions and reopens one', async () => {
    const hub = useHubTabs();
    current = session({ open: false });
    hub.sessions = [current];
    const bar = mount(TabBar, { attachTo: document.body });
    await bar.get('[data-recent-trigger]').trigger('click');
    await bar.get('.row').trigger('click');
    await flushPromises();
    expect(lastBody('/api/sessions/s1')).toEqual({ open: true });
    expect(window.location.hash).toBe('#/s/s1');
    bar.unmount();
  });
});
