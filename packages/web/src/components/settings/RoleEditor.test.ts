import type { PromptAnatomy, RolePrompt } from '@drums/protocol';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useRolePrompts } from '../../stores/role-prompts';
import { useUi } from '../../stores/ui';
import RoleEditor from './RoleEditor.vue';

const coderDefinition = { name: 'Coder', summary: 'Builds.', tools: ['post', 'impact'], access: 'shell-and-files' as const, needsRepo: true };
const coder = (over: Partial<RolePrompt> = {}): RolePrompt => ({ id: 'coder', name: 'Coder', version: 0, approach: 'Built-in', shared: '# The artifact contract', builtIn: true, overridden: false, definition: coderDefinition, ...over });
const options = { tools: [{ id: 'post', description: 'Post a note.' }, { id: 'feed', description: 'Read the feed.' }, { id: 'impact', description: 'Impact.' }], access: ['tools-only', 'shell-and-files'], taskKinds: ['build', 'research'], artifactKinds: ['html'] };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

const anatomy = (role: string, modelAware: boolean): PromptAnatomy => ({
  role,
  version: 0,
  modelAware,
  approxTokens: 120,
  parts: [
    { id: 'approach', title: 'Approach', kind: 'editable', where: 'prompt', when: 'always', source: `packages/core/src/roles/${role}.ts → ${role}Role.approach`, text: 'Built-in', approxTokens: 2, sent: true },
    { id: 'shared:artifact-contract', title: 'Artifact contract', kind: 'locked', where: 'prompt', when: 'always, in the prompt', source: 'packages/core/src/roles/artifact-contract.ts → artifactContract', text: '# The artifact contract', approxTokens: 6, sent: true },
    {
      id: 'model-rules',
      title: 'Working in the model',
      kind: 'automatic',
      where: 'every-turn',
      when: 'only for a repo with tags or a design',
      source: 'packages/core/src/overview/overview.ts → modelRulesFor',
      approxTokens: 40,
      needsModel: true,
      sent: modelAware,
      items: [{ id: 'model-rules:tag-example', title: 'Tag syntax example', kind: 'automatic', where: 'every-turn', when: 'only for a repo with tags or a design', source: 'packages/core/src/code/model.ts → MODEL_TAG_EXAMPLE', text: '/**\n * @mechanic report-export\n */', approxTokens: 8, needsModel: true, sent: modelAware }],
    },
    { id: 'messages', title: 'Message wrappers', kind: 'protocol', where: 'on-event', when: 'around messages', source: 'see each message', approxTokens: 0, sent: true, items: [{ id: 'message:drums-focus', title: '<drums-focus>', kind: 'protocol', where: 'every-turn', when: 'in front of a message', source: 'packages/core/src/focus/focus-block.ts → focusBlock', description: 'What the user looked at.', approxTokens: 0, sent: true }] },
  ],
});
const ANATOMY = /^\/api\/roles\/([^/]+)\/anatomy\?modelAware=(true|false)$/;

let routes: Record<string, () => Response>;
const fetchMock = vi.fn(async (path: string, init?: RequestInit) => {
  const key = `${init?.method ?? 'GET'} ${path}`;
  const asked = ANATOMY.exec(path);
  if (asked && !routes[key]) return json(anatomy(asked[1]!, asked[2] === 'true'));
  const route = routes[key];
  if (!route) throw new Error(`Unexpected ${key}`);
  return route();
});

const setup = async () => {
  const prompts = useRolePrompts();
  await prompts.load();
  const editor = mount(RoleEditor);
  await flushPromises();
  const save = () => editor.findAll('button').find((b) => b.text() === 'Save')!;
  const reset = () => editor.findAll('button').find((b) => b.text() === 'Reset to built-in')!;
  return { prompts, editor, save, reset };
};

beforeEach(() => {
  setActivePinia(createPinia());
  routes = {
    'GET /api/roles': () => json([coder()]),
    'GET /api/roles/coder/versions': () => json([]),
    'GET /api/roles/options': () => json(options),
  };
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe('the role editor', () => {
  it('enables Save only once the approach changed', async () => {
    const { editor, save } = await setup();
    expect(save().attributes('disabled')).toBeDefined();
    await editor.get('textarea.approach').setValue('Built-in, and more');
    expect(save().attributes('disabled')).toBeUndefined();
    await editor.get('textarea.approach').setValue('Built-in');
    expect(save().attributes('disabled')).toBeDefined();
  });

  it('saves a new version and shows it as current', async () => {
    const { editor, save, prompts } = await setup();
    routes['PUT /api/roles/coder'] = () => json(coder({ version: 1, approach: 'Mine' }));
    routes['GET /api/roles/coder/versions'] = () => json([{ version: 1, savedAt: '2026-01-01T10:00:00.000Z' }]);
    await editor.get('textarea.approach').setValue('Mine');
    await save().trigger('click');
    await flushPromises();
    expect(fetchMock).toHaveBeenCalledWith('/api/roles/coder', expect.objectContaining({ method: 'PUT', body: JSON.stringify({ approach: 'Mine' }) }));
    expect(prompts.current?.version).toBe(1);
    expect(prompts.dirty).toBe(false);
    expect(editor.text()).toContain('v1');
    expect(editor.text()).toContain('current');
  });

  it('resets to the built-in approach only after confirming', async () => {
    routes['GET /api/roles'] = () => json([coder({ version: 2, approach: 'Mine' })]);
    routes['POST /api/roles/coder/reset'] = () => json(coder());
    const { reset, prompts } = await setup();
    vi.stubGlobal('confirm', () => false);
    await reset().trigger('click');
    expect(prompts.current?.version).toBe(2);
    vi.stubGlobal('confirm', () => true);
    await reset().trigger('click');
    await flushPromises();
    expect(prompts.current?.version).toBe(0);
    expect(prompts.draft).toBe('Built-in');
  });

  it('shows a saved version read-only, and restores it as a new one', async () => {
    routes['GET /api/roles/coder/versions'] = () => json([{ version: 1, savedAt: '2026-01-01T10:00:00.000Z' }]);
    routes['GET /api/roles/coder/versions/1'] = () => json({ version: 1, approach: 'Old one' });
    routes['PUT /api/roles/coder'] = () => json(coder({ version: 2, approach: 'Old one' }));
    const { editor, prompts } = await setup();
    await editor.findAll('.versions button')[0]!.trigger('click');
    await flushPromises();
    expect(editor.get('textarea.approach').attributes('readonly')).toBeDefined();
    expect((editor.get('textarea.approach').element as HTMLTextAreaElement).value).toBe('Old one');
    await editor.findAll('button').find((b) => b.text() === 'Restore')!.trigger('click');
    await flushPromises();
    expect(prompts.current?.version).toBe(2);
    expect(prompts.viewing).toBeUndefined();
  });

  it('shows a refusal', async () => {
    const { editor, save } = await setup();
    routes['PUT /api/roles/coder'] = () => json({ error: 'The approach is empty.' }, 400);
    await editor.get('textarea.approach').setValue('x');
    await save().trigger('click');
    await flushPromises();
    expect(useUi().error).toBe('The approach is empty.');
  });

  it('shows what the agent gets as blocks in order, with the approach open and editable', async () => {
    const { editor } = await setup();
    const blocks = editor.findAll('article.block');
    expect(blocks.map((block) => block.attributes('data-part'))).toEqual(['approach', 'shared:artifact-contract', 'model-rules', 'messages']);
    expect(blocks[0]!.get('.tag').text()).toBe('editable');
    expect(blocks[0]!.find('textarea.approach').exists()).toBe(true);
    expect(blocks[1]!.get('.tag').text()).toBe('locked');
    expect(blocks[1]!.find('pre').exists()).toBe(false);
    expect(editor.findAll('textarea.approach')).toHaveLength(1);
    expect(editor.find('details.shared').exists()).toBe(false);
    expect(editor.findAll('button').map((b) => b.text())).not.toContain('Delete agent');
  });

  it('opens a locked block to its text and source, and an item inside a group', async () => {
    const { editor } = await setup();
    await editor.get('[data-part="shared:artifact-contract"] .head').trigger('click');
    expect(editor.get('[data-part="shared:artifact-contract"] pre').text()).toBe('# The artifact contract');
    expect(editor.get('[data-part="shared:artifact-contract"] .source').text()).toBe('packages/core/src/roles/artifact-contract.ts → artifactContract');
    await editor.get('[data-part="model-rules"] .head').trigger('click');
    await editor.get('[data-item="model-rules:tag-example"] .item-head').trigger('click');
    expect(editor.get('[data-item="model-rules:tag-example"] pre').text()).toContain('@mechanic report-export');
  });

  it('dims the model rules when previewing a repo without tags', async () => {
    const { editor } = await setup();
    expect(editor.get('[data-part="model-rules"]').classes()).not.toContain('dim');
    await editor.findAll('.preview button').find((b) => b.text() === 'repo without')!.trigger('click');
    await flushPromises();
    expect(fetchMock).toHaveBeenCalledWith('/api/roles/coder/anatomy?modelAware=false', undefined);
    expect(editor.get('[data-part="model-rules"]').classes()).toContain('dim');
    expect(editor.get('[data-part="model-rules"] .when').text()).toMatch(/^Not sent/);
    expect(editor.get('[data-part="approach"]').classes()).not.toContain('dim');
  });
});

describe('the role editor for a built-in agent', () => {
  const button = (editor: Awaited<ReturnType<typeof setup>>['editor'], text: string) => editor.findAll('button').find((b) => b.text() === text)!;

  it('shows the same details as a new agent, and saves them as an override', async () => {
    const { editor, prompts } = await setup();
    expect((editor.get('input[name="name"]').element as HTMLInputElement).value).toBe('Coder');
    expect((editor.get('textarea[name="summary"]').element as HTMLTextAreaElement).value).toBe('Builds.');
    expect((editor.get('input[name="needsRepo"]').element as HTMLInputElement).checked).toBe(true);
    expect((editor.get('input[name="tool-impact"]').element as HTMLInputElement).checked).toBe(true);
    expect(button(editor, 'Reset details to built-in').attributes('disabled')).toBeDefined();
    let sent: unknown;
    const edited = { ...coderDefinition, tools: ['post', 'impact', 'feed'] };
    routes['PUT /api/roles/coder/definition'] = () => json(coder({ overridden: true, definition: edited }));
    fetchMock.mockImplementationOnce(async (path: string, init?: RequestInit) => {
      sent = JSON.parse(String(init?.body));
      return routes[`${init?.method} ${path}`]!();
    });
    await editor.get('input[name="tool-feed"]').setValue(true);
    await button(editor, 'Save details').trigger('click');
    await flushPromises();
    expect(sent).toMatchObject({ tools: ['post', 'impact', 'feed'] });
    expect(prompts.current?.overridden).toBe(true);
    expect(editor.text()).toContain('details edited');
    expect(button(editor, 'Reset details to built-in').attributes('disabled')).toBeUndefined();
  });

  it('resets its details to the built-in only after confirming', async () => {
    routes['GET /api/roles'] = () => json([coder({ overridden: true, name: 'Builder', definition: { ...coderDefinition, name: 'Builder' } })]);
    routes['POST /api/roles/coder/definition/reset'] = () => json(coder());
    const { editor, prompts } = await setup();
    expect((editor.get('input[name="name"]').element as HTMLInputElement).value).toBe('Builder');
    vi.stubGlobal('confirm', () => false);
    await button(editor, 'Reset details to built-in').trigger('click');
    expect(prompts.current?.overridden).toBe(true);
    vi.stubGlobal('confirm', () => true);
    await button(editor, 'Reset details to built-in').trigger('click');
    await flushPromises();
    expect(prompts.current?.overridden).toBe(false);
    expect((editor.get('input[name="name"]').element as HTMLInputElement).value).toBe('Coder');
  });

  it('shows locked tools and access checked and disabled', async () => {
    routes['GET /api/roles'] = () => json([coder({ lockedTools: ['impact'], lockedAccess: 'shell-and-files' })]);
    const { editor } = await setup();
    const impact = editor.get('input[name="tool-impact"]').element as HTMLInputElement;
    expect(impact.checked).toBe(true);
    expect(impact.disabled).toBe(true);
    expect((editor.get('input[name="tool-feed"]').element as HTMLInputElement).disabled).toBe(false);
    expect((editor.get('select[name="access"]').element as HTMLSelectElement).disabled).toBe(true);
    expect(editor.text()).toContain("can't work without them");
  });
});

describe('the role editor for a custom agent', () => {
  const writer = (over: Partial<RolePrompt> = {}): RolePrompt => ({
    id: 'writer',
    name: 'Writer',
    version: 0,
    approach: 'You write.',
    shared: '# The artifact contract',
    builtIn: false,
    definition: { name: 'Writer', summary: 'Writes docs.', tools: ['post'] },
    ...over,
  });
  beforeEach(() => {
    routes = {
      'GET /api/roles': () => json([coder(), writer()]),
      'GET /api/roles/coder/versions': () => json([]),
      'GET /api/roles/writer/versions': () => json([]),
      'GET /api/roles/options': () => json(options),
    };
  });

  const open = async () => {
    const { prompts, editor } = await setup();
    await prompts.select('writer');
    await flushPromises();
    const button = (text: string) => editor.findAll('button').find((b) => b.text() === text)!;
    return { prompts, editor, button };
  };

  it('edits its details and saves them, keeping the approach', async () => {
    const { editor, button, prompts } = await open();
    expect((editor.get('input[name="name"]').element as HTMLInputElement).value).toBe('Writer');
    expect(button('Save details').attributes('disabled')).toBeDefined();
    let sent: unknown;
    routes['PUT /api/roles/writer/definition'] = () => json(writer({ name: 'Scribe', definition: { name: 'Scribe', summary: 'Writes docs.', tools: ['post', 'feed'] } }));
    fetchMock.mockImplementationOnce(async (path: string, init?: RequestInit) => {
      sent = JSON.parse(String(init?.body));
      return routes[`${init?.method} ${path}`]!();
    });
    await editor.get('input[name="name"]').setValue('Scribe');
    await editor.get('input[name="tool-feed"]').setValue(true);
    expect(button('Save details').attributes('disabled')).toBeUndefined();
    await button('Save details').trigger('click');
    await flushPromises();
    expect(sent).toMatchObject({ name: 'Scribe', tools: ['post', 'feed'] });
    expect(prompts.current?.name).toBe('Scribe');
    expect(prompts.definitionDirty).toBe(false);
  });

  it('deletes it only after confirming, and opens the next agent', async () => {
    const { button, prompts } = await open();
    routes['DELETE /api/roles/writer'] = () => new Response(null, { status: 204 });
    vi.stubGlobal('confirm', () => false);
    await button('Delete agent').trigger('click');
    expect(fetchMock).not.toHaveBeenCalledWith('/api/roles/writer', expect.objectContaining({ method: 'DELETE' }));
    vi.stubGlobal('confirm', () => true);
    await button('Delete agent').trigger('click');
    await flushPromises();
    expect(prompts.roles.map((role) => role.id)).toEqual(['coder']);
    expect(prompts.currentId).toBe('coder');
  });
});
