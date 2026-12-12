import type { Strategy, StrategyVersion } from '@drums/protocol';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useStrategies } from '../../stores/strategies';
import StrategyEditor from './StrategyEditor.vue';

const at = '2026-01-01T10:00:00.000Z';
const version = (n: number, over: Partial<StrategyVersion> = {}): StrategyVersion => ({
  version: n,
  savedAt: at,
  name: 'Lean build',
  whenToUse: 'Building a planned feature',
  playbook: `Playbook v${n}`,
  settings: { autonomy: 3, reviews: 'end', taskSize: 'M' },
  ...over,
});
const lean = (over: Partial<Strategy> = {}): Strategy => ({ id: 'lean', builtIn: true, current: 0, versions: [version(0)], ...over });
const mine = (): Strategy => ({ id: 'mine', builtIn: false, current: 1, versions: [version(1, { name: 'Mine', source: 'retrospective of Paging' })] });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

let routes: Record<string, (init?: RequestInit) => Response>;
const fetchMock = vi.fn(async (path: string, init?: RequestInit) => {
  const route = routes[`${init?.method ?? 'GET'} ${path}`];
  if (!route) throw new Error(`Unexpected ${init?.method ?? 'GET'} ${path}`);
  return route(init);
});

const setup = async () => {
  const strategies = useStrategies();
  await strategies.load();
  const editor = mount(StrategyEditor);
  await flushPromises();
  const button = (text: string) => editor.findAll('button').find((b) => b.text() === text);
  return { strategies, editor, button };
};

beforeEach(() => {
  setActivePinia(createPinia());
  routes = { 'GET /api/strategies': () => json([lean(), mine()]) };
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe('the strategy editor', () => {
  it('shows the settings as controls for exactly the fields of StrategySettings', async () => {
    const { editor } = await setup();
    const selects = editor.findAll('select').map((s) => (s.element as HTMLSelectElement).value);
    expect(selects).toEqual(['3', 'end', 'M']);
    expect(editor.findAll('fieldset input')).toHaveLength(4);
  });

  it('saves a new version with the changed settings, and only when something changed', async () => {
    const { editor, button, strategies } = await setup();
    expect(button('Save')!.attributes('disabled')).toBeDefined();
    let sent: unknown;
    routes['PUT /api/strategies/lean'] = (init) => {
      sent = JSON.parse(String(init?.body));
      return json(lean({ current: 1, versions: [version(0), version(1, { settings: { autonomy: 1, reviews: 'end', taskSize: 'M', maxParallel: 2 } })] }));
    };
    await editor.findAll('select')[0]!.setValue('1');
    await editor.find('fieldset input').setValue('2');
    await editor.find('fieldset input').trigger('change');
    expect(button('Save')!.attributes('disabled')).toBeUndefined();
    await button('Save')!.trigger('click');
    await flushPromises();
    expect(sent).toMatchObject({ settings: { autonomy: 1, reviews: 'end', taskSize: 'M', maxParallel: 2 } });
    expect(strategies.current?.current).toBe(1);
    expect(strategies.dirty).toBe(false);
  });

  it('edits every field of a built-in that a new strategy has: name, when to use and playbook too', async () => {
    const { editor, button, strategies } = await setup();
    expect(strategies.current?.builtIn).toBe(true);
    let sent: unknown;
    routes['PUT /api/strategies/lean'] = (init) => {
      sent = JSON.parse(String(init?.body));
      return json(lean({ current: 1, versions: [version(0), version(1, { name: 'Leaner', whenToUse: 'Small things', playbook: 'Go.' })] }));
    };
    await editor.get('input[aria-label="Name"]').setValue('Leaner');
    await editor.get('label.field input').setValue('Small things');
    await editor.get('textarea[aria-label="Playbook"]').setValue('Go.');
    await button('Save')!.trigger('click');
    await flushPromises();
    expect(sent).toEqual({ name: 'Leaner', whenToUse: 'Small things', playbook: 'Go.', settings: { autonomy: 3, reviews: 'end', taskSize: 'M' } });
    expect(button('Reset to built-in')!.attributes('disabled')).toBeUndefined();
  });

  it('starts a new strategy as a copy, and creates it', async () => {
    const { editor, button, strategies } = await setup();
    strategies.startNew();
    await flushPromises();
    expect((editor.get('input.name').element as HTMLInputElement).value).toBe('Lean build (copy)');
    routes['POST /api/strategies'] = () => json({ id: 'lean-build-copy', builtIn: false, current: 1, versions: [version(1, { name: 'Lean build (copy)' })] }, 201);
    await button('Save')!.trigger('click');
    await flushPromises();
    expect(strategies.currentId).toBe('lean-build-copy');
    expect(strategies.creating).toBe(false);
  });

  it('deletes a custom strategy and resets a built-in one, after confirming', async () => {
    const { button, strategies, editor } = await setup();
    vi.stubGlobal('confirm', () => true);
    strategies.select('mine');
    await flushPromises();
    expect(editor.text()).toContain('from retrospective of Paging');
    routes['DELETE /api/strategies/mine'] = () => new Response(null, { status: 204 });
    await button('Delete')!.trigger('click');
    await flushPromises();
    expect(strategies.strategies.map((s) => s.id)).toEqual(['lean']);
    expect(button('Reset to built-in')!.attributes('disabled')).toBeDefined();
  });

  it('restores an old version as a new one', async () => {
    routes['GET /api/strategies'] = () => json([lean({ current: 1, versions: [version(0), version(1)] })]);
    const { editor, button, strategies } = await setup();
    let sent: { playbook?: string } = {};
    routes['PUT /api/strategies/lean'] = (init) => {
      sent = JSON.parse(String(init?.body));
      return json(lean({ current: 2, versions: [version(0), version(1), version(2, { playbook: 'Playbook v0' })] }));
    };
    await editor.findAll('.versions button').at(-1)!.trigger('click');
    expect((editor.get('textarea[readonly]').element as HTMLTextAreaElement).value).toBe('Playbook v0');
    await button('Restore')!.trigger('click');
    await flushPromises();
    expect(sent.playbook).toBe('Playbook v0');
    expect(strategies.current?.current).toBe(2);
  });
});
