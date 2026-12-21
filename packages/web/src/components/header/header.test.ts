import type { Agent, Artifact, Task, WorkspaceSummary } from '@drums/protocol';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../../App.vue';
import { useAgents } from '../../stores/agents';
import { useAnswers } from '../../stores/answers';
import { useArtifacts } from '../../stores/artifacts';
import { useOrchestration } from '../../stores/orchestration';
import { useSheet } from '../../stores/sheet';
import { useTasks } from '../../stores/tasks';
import { useThreads } from '../../stores/threads';
import { useUi } from '../../stores/ui';
import { useWorkspaces } from '../../stores/workspaces';

const at = '2026-01-01T10:00:00.000Z';
const summary: WorkspaceSummary = { id: 'w1', goal: 'Checkout', status: 'input' };
const artifact = (id: string, title: string, by: string): Artifact => ({
  id,
  title,
  kind: 'html',
  renderer: 'html',
  createdAt: at,
  versions: [{ version: 1, by, note: 'n', at }],
});
const agentList: Agent[] = [
  { id: 'o', role: 'orchestrator', name: 'Orchestrator', status: 'idle' },
  { id: 'd', role: 'designer', name: 'Designer', status: 'running', task: 't1' },
  { id: 'r', role: 'reviewer', name: 'Reviewer', status: 'review', task: 't2' },
];
const taskList: Task[] = [
  { id: 't1', by: 'o', title: 'Design', role: 'designer', instruction: 'x', status: 'running', agent: 'd', createdAt: at },
  { id: 't2', by: 'o', title: 'Review', role: 'reviewer', instruction: 'x', status: 'done', agent: 'r', createdAt: at },
];

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchMock = vi.fn(async () => new Response('{"recipients":[],"held":[]}', { status: 200 }));
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

/** An orchestrated workspace with two answered artifacts: one by the Designer, one by the Reviewer. */
function shell() {
  const pinia = createPinia();
  setActivePinia(pinia);
  const workspaces = useWorkspaces();
  workspaces.workspaces = [summary];
  workspaces.currentId = 'w1';
  useUi().page = 'workspace';
  useOrchestration().load('w1', { mode: 'orchestrated' });
  useAgents().load(agentList);
  useTasks().load(taskList);
  useArtifacts().load([artifact('a1', 'Mockup', 'd'), artifact('a2', 'Review', 'r')]);
  useAnswers().load([
    { artifact: 'a1', version: 1, answers: [{ name: 'q', label: 'Layout', value: 'B' }] },
    { artifact: 'a2', version: 1, answers: [{ name: 'q', label: 'Ok', value: 'yes' }] },
  ]);
  return mount(App, { attachTo: document.body, global: { plugins: [pinia] } });
}

describe('the Send breakdown', () => {
  it('says Held once per group and shows a held message as a plain row', async () => {
    const app = shell();
    useAgents().setHeld([
      { id: 'h1', agent: 'r', at, kind: 'message', text: 'Also check the phone layout.' },
      { id: 'h2', agent: 'o', at, kind: 'message', text: 'Plan the next round.' },
    ]);
    await app.get('header .send').trigger('click');
    for (const [selector, text] of [['[data-group="r"]', 'Also check the phone layout.'], ['[data-held="o"]', 'Plan the next round.']] as const) {
      const group = app.get(selector);
      expect(group.findAll('.tag').map((tag) => tag.text())).toEqual(['Held']);
      expect(group.get('.held-line .held').classes()).toContain('compact');
      expect(group.get('.held-line').text()).toContain(text);
    }
    app.unmount();
  });
  it('groups by latest editor, sends a changed recipient and a skipped group', async () => {
    const app = shell();
    await app.get('header .send').trigger('click');
    const designer = app.get('[data-group="d"]');
    expect(designer.text()).toContain('Mockup v1');
    expect(designer.get('.tag').text()).toBe('Held');
    await designer.get('.recipient-chip').trigger('click');
    await designer.findAll('[role="menuitemradio"]').find((row) => row.text().includes('Orchestrator'))!.trigger('click');
    expect(app.get('[data-group="d"] .changed').text()).toContain('Changed from Designer (latest editor)');
    await app.get('[data-group="r"] input[type="checkbox"]').setValue(false);
    await app.get('[aria-label="Send"] button.primary').trigger('click');
    await flushPromises();
    const [url, init] = fetchMock.mock.calls.at(-1) as [string, RequestInit];
    expect(url).toBe('/api/workspaces/w1/send');
    expect(JSON.parse(init.body as string)).toEqual({ recipients: { d: 'o' }, skip: ['r'] });
    expect(useUi().sendOpen).toBe(false);
    app.unmount();
  });

  it('closes on Esc after a recipient menu inside it, and on a click outside', async () => {
    const app = shell();
    const esc = () => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await app.get('header .send').trigger('click');
    await app.get('[data-group="d"] .recipient-chip').trigger('click');
    expect(app.find('[data-group="d"] [role="menu"]').exists()).toBe(true);
    esc();
    await flushPromises();
    expect(app.find('[data-group="d"] [role="menu"]').exists()).toBe(false);
    expect(useUi().sendOpen).toBe(true);
    esc();
    await flushPromises();
    expect(useUi().sendOpen).toBe(false);
    await app.get('header .send').trigger('click');
    expect(useUi().sendOpen).toBe(true);
    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(useUi().sendOpen).toBe(false);
    app.unmount();
  });

  it('stays open when focus moves into an artifact frame', async () => {
    const app = shell();
    await app.get('header .send').trigger('click');
    // happy-dom loads no frames: the frame only has to be the active element after the blur.
    const active = vi.spyOn(document, 'activeElement', 'get').mockReturnValue(document.createElement('iframe'));
    window.dispatchEvent(new Event('blur'));
    await new Promise((resolve) => setTimeout(resolve));
    expect(useUi().sendOpen).toBe(true);
    active.mockRestore();
    app.unmount();
  });

  it('resets a changed recipient', async () => {
    const app = shell();
    await app.get('header .send').trigger('click');
    await app.get('[data-group="r"] .recipient-chip').trigger('click');
    await app.get('[data-group="r"]').findAll('[role="menuitemradio"]')[0]!.trigger('click');
    await app.get('[data-group="r"] .changed button').trigger('click');
    expect(app.find('[data-group="r"] .changed').exists()).toBe(false);
    app.unmount();
  });
});

describe("the composer's recipient", () => {
  it('defaults to the Orchestrator, then the latest editor of the open artifact; a pick is blue until something else opens', async () => {
    const app = shell();
    const chip = () => app.get('.composer .recipient-chip');
    expect(chip().text()).toBe('To: Orchestrator ▾');
    useSheet().openArtifact('a2');
    await flushPromises();
    expect(chip().text()).toBe('To: Reviewer ▾');
    expect(app.get('.composer .outcome').text()).toBe('resumes it');
    await chip().trigger('click');
    await app.get('.composer').findAll('[role="menuitemradio"]').find((row) => row.text().includes('Designer'))!.trigger('click');
    expect(chip().text()).toBe('To: Designer ▾');
    expect(chip().classes()).toContain('picked');
    expect(app.get('.composer .outcome').text()).toBe('held until it stops');
    useSheet().openArtifact('a1');
    await flushPromises();
    expect(chip().classes()).not.toContain('picked');
    app.unmount();
  });
});

describe('Needs you', () => {
  it('lists unsent answers, and an item opens its task and artifact and flashes the node', async () => {
    const app = shell();
    await app.get('[aria-label="Needs you"]').trigger('click');
    const panel = app.get('[role="dialog"][aria-label="Needs you"]');
    const items = panel.findAll('.item');
    expect(items.map((item) => item.text())).toEqual(['Designer · t1Mockup · 1 answer not sent', 'Reviewer · t2Review · 1 answer not sent']);
    await items[1]!.get('button.go').trigger('click');
    await flushPromises();
    expect(useTasks().selectedId).toBe('t2');
    expect(useSheet().top).toEqual({ kind: 'artifact', id: 'a2' });
    expect(document.querySelector('[data-node="t2"]')?.classList.contains('flash')).toBe(true);
    expect(app.find('[role="dialog"][aria-label="Needs you"]').exists()).toBe(false);
    app.unmount();
  });

  it('answers a gate in place', async () => {
    const app = shell();
    useThreads().load([], [], [{ id: 'p1', agent: 'o', tool: 'gate', title: 'Plan: 3 tasks', detail: 'plan', at, status: 'pending', gate: { kind: 'plan' } }]);
    await app.get('[aria-label="Needs you"]').trigger('click');
    const panel = app.get('[role="dialog"][aria-label="Needs you"]');
    expect(panel.get('.item').text()).toContain('Approve the plan');
    await panel.findAll('button').find((b) => b.text() === 'Allow')!.trigger('click');
    await flushPromises();
    expect(fetchMock).toHaveBeenCalledWith('/api/workspaces/w1/agents/o/permissions/p1', expect.objectContaining({ body: '{"decision":"allow"}' }));
    app.unmount();
  });
});

describe('phones', () => {
  it('has autonomy, metrics, all artifacts and the details under ⋯, and no autonomy in the details', async () => {
    const app = shell();
    await app.get('[data-more-trigger]').trigger('click');
    const more = app.get('[role="dialog"][aria-label="More"]');
    expect(more.text()).toContain('Autonomy');
    await more.findAll('button').find((button) => button.text().includes('All artifacts'))!.trigger('click');
    expect(useSheet().top?.kind).toBe('all');
    expect(app.find('[aria-label="More"][role="dialog"]').exists()).toBe(false);
    await app.get('[data-more-trigger]').trigger('click');
    await app.findAll('[aria-label="More"] button').find((button) => button.text().includes('Workspace details'))!.trigger('click');
    expect(app.get('[aria-label="Workspace details"]').text()).not.toContain('Autonomous');
    app.unmount();
  });

  it('opens a task with ← back to the timeline, and an artifact with ← back to the task', async () => {
    const app = shell();
    await app.get('[data-node="t1"] .head').trigger('click');
    expect(app.get('.timeline').classes()).toContain('focused');
    await app.get('[data-node="t1"] .card').trigger('click');
    expect(useSheet().top).toEqual({ kind: 'artifact', id: 'a1' });
    await app.get('.view .sheet-back').trigger('click');
    expect(useSheet().isOpen).toBe(false);
    expect(useTasks().selectedId).toBe('t1');
    await app.get('.crumbs .up').trigger('click');
    expect(app.get('.timeline').classes()).not.toContain('focused');
    app.unmount();
  });

  it("takes the browser's back button as one step back", async () => {
    const app = shell();
    await app.get('[data-node="t1"] .head').trigger('click');
    await app.get('[data-node="t1"] .card').trigger('click');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(useSheet().isOpen).toBe(false);
    expect(useTasks().selectedId).toBe('t1');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(useTasks().selectedId).toBeUndefined();
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(useTasks().selectedId).toBeUndefined();
    app.unmount();
  });
});
