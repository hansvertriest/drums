import type { OneOffSession, SessionLogEntry } from '@drums/protocol';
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
  title: 'Fix the build',
  status: 'idle',
  open: true,
  cost,
  createdAt: at,
  lastActiveAt: at,
  ...rest,
});
const log: SessionLogEntry[] = [
  { seq: 1, at, kind: 'user', text: 'Fix it' },
  { seq: 2, at, kind: 'tool', tool: 'Read', summary: 'package.json' },
  { seq: 3, at, kind: 'assistant', text: 'Done **now**' },
  { seq: 4, at, kind: 'turn-ended', outcome: 'success' },
  { seq: 5, at, kind: 'permission-requested', id: 'p1', tool: 'Bash', title: 'Run npm test?', detail: 'npm test' },
  { seq: 6, at, kind: 'permission-settled', id: 'p1', outcome: 'allowed' },
  { seq: 7, at, kind: 'turn-ended', outcome: 'error', error: 'Boom.' },
  { seq: 8, at, kind: 'turn-ended', outcome: 'stopped' },
];

const fetchMock = vi.fn();
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
let current: OneOffSession;
let entries: SessionLogEntry[];

beforeEach(() => {
  setActivePinia(createPinia());
  current = session();
  entries = log;
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (path: string, init?: RequestInit) => {
    if (path === '/api/sessions/s1' && init?.method === 'PATCH') return json({ ...current, ...JSON.parse(init.body as string) });
    if (path === '/api/sessions/s1') return json({ session: current, log: entries });
    if (path === '/api/sessions/s1/messages') return json({ ...current, status: 'working' });
    if (path.startsWith('/api/sessions/s1/')) return new Response(null, { status: 204 });
    return json({ error: 'no' }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

const view = async (s = current) => {
  const wrapper = mount(SessionView, { props: { session: s } });
  await flushPromises();
  return wrapper;
};
const lastBody = (path: string) => JSON.parse(fetchMock.mock.calls.filter(([p]) => p === path).at(-1)![1].body as string);

describe('a session tab', () => {
  it('replays the log: messages, markdown, tool lines, settled permissions and turn errors', async () => {
    const wrapper = await view();
    expect(wrapper.get('.user').text()).toBe('Fix it');
    expect(wrapper.get('.tool').text()).toContain('Read package.json');
    expect(wrapper.get('.text.md').html()).toContain('<b>now</b>');
    expect(wrapper.get('.permission').text()).toContain('Allowed');
    expect(wrapper.find('.permission .acts').exists()).toBe(false);
    expect(wrapper.get('.error').text()).toBe('The turn failed. Boom.');
    expect(wrapper.get('.stopped').text()).toBe('Stopped.');
  });

  it('shows its folder and cost in the header', async () => {
    const wrapper = await view();
    expect(wrapper.get('.folder').text()).toBe('/code/drums');
    expect(wrapper.get('.cost').text()).toBe('$0.42 · 1.5k tokens');
  });

  it('sends with Enter and clears the box', async () => {
    entries = [];
    const wrapper = await view();
    const box = wrapper.get('textarea');
    await box.setValue('Go on');
    await box.trigger('keydown', { key: 'Enter' });
    await flushPromises();
    expect(lastBody('/api/sessions/s1/messages')).toEqual({ text: 'Go on' });
    expect((box.element as HTMLTextAreaElement).value).toBe('');
  });

  it('is disabled while working, with Stop to interrupt', async () => {
    current = session({ status: 'working' });
    const wrapper = await view();
    expect(wrapper.get('textarea').attributes('disabled')).toBeDefined();
    expect(wrapper.get('.working').text()).toContain('working…');
    await wrapper.get('.stop').trigger('click');
    expect(fetchMock).toHaveBeenCalledWith('/api/sessions/s1/interrupt', expect.objectContaining({ method: 'POST' }));
  });

  it('asks inline for a pending permission and sends the answer', async () => {
    current = session({ status: 'waiting-permission' });
    entries = [{ seq: 1, at, kind: 'permission-requested', id: 'p9', tool: 'Bash', title: 'Run rm?', detail: 'rm -rf dist' }];
    const wrapper = await view();
    expect(wrapper.get('.permission').classes()).toContain('pending');
    expect(wrapper.get('.working').text()).toContain('waiting for you');
    await wrapper.get('.permission .allow').trigger('click');
    await flushPromises();
    expect(lastBody('/api/sessions/s1/permissions/p9')).toEqual({ decision: 'allow' });
  });

  it('offers no Allow or Deny for a request the session no longer waits on, and shows notices', async () => {
    current = session({ status: 'error' });
    entries = [
      { seq: 1, at, kind: 'permission-requested', id: 'p9', tool: 'Bash', title: 'Run rm?', detail: 'rm -rf dist' },
      { seq: 2, at, kind: 'notice', text: 'Started a fresh one.' },
    ];
    const wrapper = await view();
    expect(wrapper.find('.permission .acts').exists()).toBe(false);
    expect(wrapper.get('.permission').text()).toContain('No longer waiting');
    expect(wrapper.get('.notice').text()).toBe('Started a fresh one.');
  });

  it('follows live entries from the hub stream', async () => {
    entries = [];
    const wrapper = await view();
    useHubTabs().onEvent({ type: 'session.event', session: 's1', entry: { seq: 1, at, kind: 'assistant', text: 'Live' } });
    await flushPromises();
    expect(wrapper.get('.text.md').text()).toBe('Live');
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
    hub.sessions = [session({ status: 'waiting-permission' }), session({ id: 's2', title: 'Closed', open: false })];
    const bar = mount(TabBar);
    const tabs = bar.findAll('[role="tab"]');
    expect(tabs.map((tab) => tab.text())).toEqual(['◎Mission Control', 'Fix the build']);
    expect(bar.get('.tab.session .dot').classes()).toContain('st-input');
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
