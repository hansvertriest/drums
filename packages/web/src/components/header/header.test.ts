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
