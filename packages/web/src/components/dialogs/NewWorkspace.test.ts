import type { Strategy } from '@drums/protocol';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import NewWorkspace from './NewWorkspace.vue';

const strategy = (id: string, name: string): Strategy => ({
  id,
  builtIn: true,
  current: 0,
  versions: [{ version: 0, savedAt: '1970-01-01T00:00:00.000Z', name, whenToUse: name, playbook: name, settings: { autonomy: 2, reviews: 'end', taskSize: 'M' } }],
});
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
/** What `POST /api/workspaces` was sent; it then answers 400 so the store doesn't go on to open it. */
const created: unknown[] = [];
const fetchMock = vi.fn(async (path: string, init?: RequestInit) => {
  if (path === '/api/projects') return json([{ name: 'api', base: 'main', branches: ['main', 'dev'] }]);
  if (path === '/api/strategies') return json([strategy('lean', 'Lean build'), strategy('explore', 'Explore')]);
  if (path === '/api/workspaces' && init?.method === 'POST') {
    created.push(JSON.parse(String(init.body)));
    return json({ error: 'stop here' }, 400);
  }
  throw new Error(`Unexpected ${path}`);
});

beforeEach(() => {
  setActivePinia(createPinia());
  created.length = 0;
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const open = async () => {
  const dialog = mount(NewWorkspace, { attachTo: document.body });
  await flushPromises();
  return dialog;
};
const submit = async (dialog: Awaited<ReturnType<typeof open>>) => {
  await dialog.get('form').trigger('submit');
  await flushPromises();
};

describe('a new workspace', () => {
  it('asks for a name, focused and required, and no goal', async () => {
    const dialog = await open();
    expect(document.activeElement).toBe(dialog.get('input#name').element);
    expect(dialog.find('textarea').exists()).toBe(false);
    expect(dialog.get('button[type="submit"]').attributes('disabled')).toBeDefined();
    await dialog.get('input#name').setValue('Onboarding');
    expect(dialog.get('button[type="submit"]').attributes('disabled')).toBeUndefined();
    dialog.unmount();
  });

  it('is orchestrated by default on the default strategy, without letting drums choose', async () => {
    const dialog = await open();
    expect((dialog.get('label.orchestrate input').element as HTMLInputElement).checked).toBe(true);
    const select = dialog.get('select#strategy');
    expect(select.findAll('option').map((o) => o.text())).toEqual(['Default', 'Lean build', 'Explore']);
    expect((select.element as HTMLSelectElement).value).toBe('default');
    await dialog.get('input#name').setValue('Onboarding');
    await submit(dialog);
    expect(created).toEqual([{ title: 'Onboarding', repos: [], mode: 'orchestrated', strategy: 'default' }]);
    dialog.unmount();
  });

  it('can be switched to agents you add yourself', async () => {
    const dialog = await open();
    await dialog.get('label.orchestrate input').setValue(false);
    expect(dialog.find('select#strategy').exists()).toBe(false);
    await dialog.get('input#name').setValue('Onboarding');
    await submit(dialog);
    expect(created).toEqual([{ title: 'Onboarding', repos: [] }]);
    dialog.unmount();
  });

  it('shows the branch only with a repo, filled from the name until you edit it', async () => {
    const dialog = await open();
    await dialog.get('input#name').setValue('Checkout v2!');
    expect(dialog.find('input#branch').exists()).toBe(false);
    await dialog.get('.repo input[type="checkbox"]').setValue(true);
    const branch = () => (dialog.get('input#branch').element as HTMLInputElement).value;
    expect(branch()).toBe('drums/checkout-v2');
    await dialog.get('input#name').setValue('Checkout v3');
    expect(branch()).toBe('drums/checkout-v3');
    await dialog.get('input#branch').setValue('fix/checkout');
    await dialog.get('input#name').setValue('Checkout v4');
    expect(branch()).toBe('fix/checkout');
    await submit(dialog);
    expect(created).toEqual([{ title: 'Checkout v4', repos: [{ name: 'api', base: 'main' }], branch: 'fix/checkout', mode: 'orchestrated', strategy: 'default' }]);
    dialog.unmount();
  });
});
