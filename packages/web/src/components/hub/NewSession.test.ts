import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import NewSession from './NewSession.vue';

const at = '2026-01-01T10:00:00.000Z';
const cost = { costUsd: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, turns: 0 };
const fetchMock = vi.fn();
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const posts = () => fetchMock.mock.calls.filter(([path, init]) => path === '/api/sessions' && init?.method === 'POST').map(([, init]) => JSON.parse(init.body as string));

beforeEach(() => {
  setActivePinia(createPinia());
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (path: string, init?: RequestInit) => {
    if (path !== '/api/sessions' || init?.method !== 'POST') return json({ error: 'no' }, 404);
    const body = JSON.parse(init.body as string);
    if (!body.trust) return json({ error: 'Trust it?', code: 'untrusted-folder' }, 409);
    return json({ id: 'n', folder: body.folder, claudeSessionId: 'c-n', title: 'New session', status: 'running', open: true, cost, createdAt: at, lastActiveAt: at }, 201);
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe('a new session', () => {
  it('asks once to trust a new folder, and starts with the answer', async () => {
    const wrapper = mount(NewSession);
    await wrapper.get('#session-folder').setValue('/Users/me/cloned');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(wrapper.get('h3').text()).toBe('Trust this folder?');
    expect(wrapper.text()).toContain('.claude settings and hooks will apply');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(posts()).toEqual([{ folder: '/Users/me/cloned' }, { folder: '/Users/me/cloned', trust: true }]);
    expect(wrapper.emitted('close')).toHaveLength(1);
  });
});
