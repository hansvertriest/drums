import type { RolePrompt } from '@drums/protocol';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_TOOLS, useRolePrompts } from '../../stores/role-prompts';
import { useUi } from '../../stores/ui';
import NewRoleForm from './NewRoleForm.vue';
import RoleList from './RoleList.vue';

const coder: RolePrompt = { id: 'coder', name: 'Coder', version: 0, approach: 'Built-in', shared: '', builtIn: true, definition: { name: 'Coder', summary: 'Builds.', tools: ['post'] } };
const options = {
  tools: [...DEFAULT_TOOLS, 'impact'].map((id) => ({ id, description: `Does ${id}.` })),
  access: ['tools-only', 'shell-and-files'],
  taskKinds: ['build', 'review', 'fix', 'research', 'design'],
  artifactKinds: ['html'],
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

let routes: Record<string, (init?: RequestInit) => Response>;
const fetchMock = vi.fn(async (path: string, init?: RequestInit) => {
  const key = `${init?.method ?? 'GET'} ${path}`;
  const route = routes[key];
  if (!route) throw new Error(`Unexpected ${key}`);
  return route(init);
});

beforeEach(() => {
  setActivePinia(createPinia());
  routes = {
    'GET /api/roles': () => json([coder]),
    'GET /api/roles/coder/versions': () => json([]),
    'GET /api/roles/options': () => json(options),
  };
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

const setup = async () => {
  const prompts = useRolePrompts();
  await prompts.load();
  const list = mount(RoleList);
  await list.findAll('button').find((b) => b.text() === '+ New agent')!.trigger('click');
  // SettingsPage wires the list's `create` to this.
  expect(list.emitted('create')).toHaveLength(1);
  await prompts.startNew();
  const form = mount(NewRoleForm);
  await flushPromises();
  const create = () => form.findAll('button').find((b) => b.text() === 'Create agent')!;
  return { prompts, list, form, create };
};

describe('the new agent form', () => {
  it('preselects the default tools and tools-only access, and offers every tool and task kind', async () => {
    const { form } = await setup();
    const checked = form.findAll('input[type="checkbox"]').filter((box) => box.attributes('name')?.startsWith('tool-') && (box.element as HTMLInputElement).checked);
    expect(checked.map((box) => box.attributes('name'))).toEqual(DEFAULT_TOOLS.map((id) => `tool-${id}`));
    expect(form.find('input[name="tool-impact"]').exists()).toBe(true);
    expect((form.get('select[name="access"]').element as HTMLSelectElement).value).toBe('tools-only');
    expect(form.findAll('select[name="defaultTaskKind"] option').map((o) => o.attributes('value'))).toEqual(['', 'build', 'review', 'fix', 'research', 'design']);
    expect(form.text()).toContain('the orchestrator and role picker read this');
  });

  it('creates the agent only once name, summary and approach are there, and selects it in the list', async () => {
    const { form, create, prompts, list } = await setup();
    expect(create().attributes('disabled')).toBeDefined();
    let sent: unknown;
    const writer: RolePrompt = { id: 'tech-writer', name: 'Tech Writer', version: 0, approach: 'You write docs.', shared: '', builtIn: false, definition: { name: 'Tech Writer', summary: 'Writes the docs.', tools: [...DEFAULT_TOOLS, 'impact'], access: 'shell-and-files', needsRepo: true, defaultTaskKind: 'research' } };
    routes['POST /api/roles'] = (init) => {
      sent = JSON.parse(String(init?.body));
      return json(writer, 201);
    };
    routes['GET /api/roles/tech-writer/versions'] = () => json([]);
    await form.get('input[name="name"]').setValue('Tech Writer');
    await form.get('textarea[name="summary"]').setValue('Writes the docs.');
    await form.get('select[name="access"]').setValue('shell-and-files');
    await form.get('select[name="defaultTaskKind"]').setValue('research');
    await form.get('input[name="needsRepo"]').setValue(true);
    await form.get('input[name="tool-impact"]').setValue(true);
    expect(create().attributes('disabled')).toBeDefined();
    await form.get('textarea[name="approach"]').setValue('You write docs.');
    expect(create().attributes('disabled')).toBeUndefined();
    await form.get('form').trigger('submit');
    await flushPromises();
    expect(sent).toEqual({ name: 'Tech Writer', summary: 'Writes the docs.', approach: 'You write docs.', tools: [...DEFAULT_TOOLS, 'impact'], access: 'shell-and-files', needsRepo: true, defaultTaskKind: 'research' });
    expect(prompts.creating).toBe(false);
    expect(prompts.currentId).toBe('tech-writer');
    expect(list.get('.role.on').text()).toContain('Tech Writer');
    expect(list.get('.role.on').text()).toContain('custom');
  });

  it('shows a refusal and keeps the form', async () => {
    const { form, prompts } = await setup();
    routes['POST /api/roles'] = () => json({ error: 'There is already a role coder.' }, 409);
    await form.get('input[name="name"]').setValue('Coder');
    await form.get('textarea[name="summary"]').setValue('x');
    await form.get('textarea[name="approach"]').setValue('y');
    await form.get('form').trigger('submit');
    await flushPromises();
    expect(useUi().error).toBe('There is already a role coder.');
    expect(prompts.creating).toBe(true);
  });
});
