import type { ToldPart, ToldTurn } from '@drums/protocol';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useWorkspaces } from '../../stores/workspaces';
import ToldSheet from './ToldSheet.vue';

const part = (id: string, over: Partial<ToldPart> = {}): ToldPart => ({ id, title: id, kind: 'overview', text: `text of ${id}`, approxTokens: 10, sent: true, ...over });
const turns: ToldTurn[] = [
  { seq: 1, at: '2026-12-12T10:00:00.000Z', kind: 'start', approxTokens: 50, parts: [part('approach', { kind: 'prompt', title: 'Approach' })] },
  {
    seq: 2,
    at: '2026-12-12T10:01:00.000Z',
    kind: 'message',
    approxTokens: 30,
    parts: [part('overview:goal', { switchable: false }), part('overview:posts', { switchable: true }), part('user', { kind: 'user', switchable: false })],
  },
  { seq: 3, at: '2026-12-12T10:02:00.000Z', kind: 'nudge', approxTokens: 5, parts: [part('nudge:commit', { kind: 'nudge', switchable: true, sent: false })] },
];
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

let off: string[];
let shown: ToldTurn[];
const fetchMock = vi.fn(async (path: string, init?: RequestInit) => {
  const key = `${init?.method ?? 'GET'} ${path}`;
  if (key === 'GET /api/workspaces/w1/agents/coder-1/told') return json({ agent: 'coder-1', turns: shown });
  if (key === 'GET /api/workspaces/w1/switches') return json({ off });
  if (key === 'PUT /api/workspaces/w1/switches') {
    const { id, on } = JSON.parse(init!.body as string) as { id: string; on: boolean };
    off = on ? off.filter((o) => o !== id) : [...off, id];
    return json({ off });
  }
  throw new Error(`Unexpected ${key}`);
});

const setup = async () => {
  useWorkspaces().currentId = 'w1';
  const sheet = mount(ToldSheet, { props: { agent: 'coder-1' } });
  await flushPromises();
  return sheet;
};

beforeEach(() => {
  setActivePinia(createPinia());
  off = ['nudge:commit'];
  shown = turns;
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe('ToldSheet', () => {
  it('lists the turns, the newest picked, with its parts', async () => {
    const sheet = await setup();
    expect(sheet.findAll('[data-turn]').map((b) => b.text())).toEqual(['Start', 'Turn 2', 'Turn 3']);
    expect(sheet.get('[data-turn="3"]').attributes('aria-pressed')).toBe('true');
    const nudge = sheet.get('[data-part="nudge:commit"]');
    expect(nudge.classes()).toContain('dim');
    expect(nudge.text()).toContain('off');
    expect(nudge.text()).toContain('~10 tokens');
    expect(nudge.find('pre').exists()).toBe(false);
    await nudge.get('.head').trigger('click');
    expect(sheet.get('[data-part="nudge:commit"] pre').text()).toBe('text of nudge:commit');
    expect((sheet.get('[data-part="nudge:commit"] input[role="switch"]').element as HTMLInputElement).checked).toBe(false);
  });

  it('switches turns; the start has no switches', async () => {
    const sheet = await setup();
    await sheet.get('[data-turn="2"]').trigger('click');
    expect(sheet.findAll('[data-part]').map((p) => p.attributes('data-part'))).toEqual(['overview:goal', 'overview:posts', 'user']);
    expect(sheet.text()).toContain('Switches apply to this workspace from the next turn.');
    expect(sheet.find('[data-part="user"] input').exists()).toBe(false);

    await sheet.get('[data-turn="1"]').trigger('click');
    expect(sheet.get('[data-part="approach"]').text()).toContain('prompt');
    expect(sheet.findAll('input[role="switch"]')).toHaveLength(0);
    expect(sheet.text()).not.toContain('Switches apply');
  });

  it('a switch calls the API; fixed blocks are disabled', async () => {
    const sheet = await setup();
    await sheet.get('[data-turn="2"]').trigger('click');
    const goal = sheet.get('[data-part="overview:goal"] input[role="switch"]');
    expect(goal.attributes('disabled')).toBeDefined();
    expect((goal.element as HTMLInputElement).checked).toBe(true);
    expect(sheet.get('[data-part="overview:goal"]').text()).toContain('drums needs it');

    const posts = sheet.get('[data-part="overview:posts"] input[role="switch"]');
    expect((posts.element as HTMLInputElement).checked).toBe(true);
    await posts.setValue(false);
    await flushPromises();
    const put = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT')!;
    expect(JSON.parse(put[1]!.body as string)).toEqual({ id: 'overview:posts', on: false });
    expect(off).toEqual(['nudge:commit', 'overview:posts']);
    expect((sheet.get('[data-part="overview:posts"] input[role="switch"]').element as HTMLInputElement).checked).toBe(false);
  });

  it('labels turns by their number, which stays as older ones are dropped', async () => {
    shown = turns.slice(2);
    const sheet = await setup();
    expect(sheet.findAll('[data-turn]').map((b) => b.text())).toEqual(['Turn 3']);
  });

  it('opens one of two parts that share an id, and leaves the other closed', async () => {
    shown = [{ seq: 4, at: '2026-12-12T10:03:00.000Z', kind: 'message', approxTokens: 2, parts: [part('user', { kind: 'user', text: 'first' }), part('user', { kind: 'user', text: 'second' })] }];
    const sheet = await setup();
    const [first, second] = sheet.findAll('[data-part="user"]');
    await second!.get('.head').trigger('click');
    expect(first!.find('pre').exists()).toBe(false);
    expect(first!.get('.head').attributes('aria-expanded')).toBe('false');
    expect(second!.get('pre').text()).toBe('second');
  });

  it('cautions under the switches whose loss is not obvious', async () => {
    shown = [{ seq: 4, at: '2026-12-12T10:03:00.000Z', kind: 'message', approxTokens: 2, parts: [part('overview:roles', { switchable: true }), part('overview:posts', { switchable: true })] }];
    const sheet = await setup();
    expect(sheet.get('[data-part="overview:roles"] .caution').text()).toBe('Agents use this to hand work over.');
    expect(sheet.find('[data-part="overview:posts"] .caution').exists()).toBe(false);
  });
});
