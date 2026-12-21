import type { Agent, Artifact, Task } from '@drums/protocol';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../../App.vue';
import { useAgents } from '../../stores/agents';
import { useAnswers } from '../../stores/answers';
import { useArtifacts } from '../../stores/artifacts';
import { useOrchestration } from '../../stores/orchestration';
import { useTasks } from '../../stores/tasks';
import { useThreads } from '../../stores/threads';
import { useUi } from '../../stores/ui';
import { useWorkspaces } from '../../stores/workspaces';

const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 10, minute)).toISOString();
const agents: Agent[] = [
  { id: 'o', role: 'orchestrator', name: 'Orchestrator', status: 'idle' },
  { id: 's', role: 'scoper', name: 'Scoper', status: 'idle', task: 't1', parent: 'o' },
  { id: 'd', role: 'designer', name: 'Designer', status: 'running', task: 't2', parent: 'o' },
];
const task = (id: string, over: Partial<Task> = {}): Task => ({ id, by: 'o', role: 'scoper', title: `Task ${id}`, instruction: 'x', status: 'queued', createdAt: at(1), ...over });
const tasks = [task('t1', { agent: 's', status: 'done', createdAt: at(2) }), task('t2', { agent: 'd', role: 'designer', status: 'running', createdAt: at(4), size: 'M' })];
const artifact = (id: string, title: string, by: string[]): Artifact => ({
  id,
  title,
  kind: 'html',
  renderer: 'html',
  createdAt: at(0),
  versions: by.map((agent, i) => ({ version: i + 1, by: agent, note: '', at: at(i) })),
});

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchMock = vi.fn(async () => new Response('{"held":false}', { status: 202 }));
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

function orchestrated(extra: { tasks?: Task[]; agents?: Agent[] } = {}) {
  const pinia = createPinia();
  setActivePinia(pinia);
  const workspaces = useWorkspaces();
  workspaces.workspaces = [{ id: 'w1', goal: 'Checkout', status: 'running' }];
  workspaces.currentId = 'w1';
  useUi().page = 'workspace';
  useOrchestration().load('w1', { mode: 'orchestrated' });
  useAgents().load(extra.agents ?? agents);
  useTasks().load(extra.tasks ?? tasks);
  useArtifacts().load([artifact('a1', 'Plan', ['o']), artifact('a2', 'Scope', ['s', 'd']), artifact('a3', 'Notes', ['s'])]);
  useThreads().load(
    [
      { kind: 'note', seq: 1, agent: 'o', at: at(3), title: 'Delegating design', message: '' },
      { kind: 'note', seq: 2, agent: 's', at: at(3), title: 'Scope ready', message: '' },
      { kind: 'note', seq: 3, agent: 'd', at: at(5), title: 'Sketching', message: '' },
    ],
    [],
  );
  return mount(App, { global: { plugins: [pinia] } });
}

const nodeOf = (app: ReturnType<typeof orchestrated>, id: string) => app.get(`[data-node="${id}"]`);
const openPin = (app: ReturnType<typeof orchestrated>) => nodeOf(app, 'orchestrator').get('.toggle').trigger('click');

describe('the timeline with an orchestrator', () => {
  it('pins the orchestrator as one line that opens to its own artifacts, and puts its messages between the tasks', async () => {
    const app = orchestrated();
    const pin = nodeOf(app, 'orchestrator');
    expect(pin.get('.toggle').text()).toMatch(/Orchestrator\s*· 1 artifact ▾/);
    expect(pin.find('.card').exists()).toBe(false);
    await pin.get('.toggle').trigger('click');
    expect(pin.findAll('.card b').map((b) => b.text())).toEqual(['Plan']);
    expect(useUi().pinOpen).toEqual({ w1: true });
    const spine = app.get('.spine');
    expect(spine.text()).toMatch(/Scoper · t1.*Delegating design.*Designer · t2/s);
    expect(spine.text()).not.toContain('Sketching');
  });

  it('shows an orchestrator artifact that waits on answers as a chip on the closed line', async () => {
    const app = orchestrated();
    useAnswers().load([{ artifact: 'a1', version: 1, answers: [{ name: 'q', label: 'Q', value: 'x' }] }]);
    await flushPromises();
    const chip = nodeOf(app, 'orchestrator').get('.chip');
    expect(chip.text()).toMatch(/Plan\s*1/);
    await chip.trigger('click');
    expect(useArtifacts().currentId).toBe('a1');
    await openPin(app);
    expect(nodeOf(app, 'orchestrator').find('.chip').exists()).toBe(false);
  });

  it('opens at the end of the timeline, and goes back there from an open node', async () => {
    const height = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(1000);
    const app = orchestrated();
    await flushPromises();
    const scroller = app.get('.timeline .scroll').element as HTMLElement;
    expect(scroller.scrollTop).toBe(1000);
    scroller.scrollTop = 0;
    await nodeOf(app, 't2').get('.head').trigger('click');
    await app.get('.crumbs .back').trigger('click');
    await flushPromises();
    expect(scroller.scrollTop).toBe(1000);
    height.mockRestore();
  });

  it('shows status, size and the artifact count with the pending answers on a task node', () => {
    const app = orchestrated();
    useAnswers().load([{ artifact: 'a2', version: 2, answers: [{ name: 'q', label: 'Q', value: 'x' }] }]);
    return flushPromises().then(() => {
      const head = nodeOf(app, 't2').get('.head');
      expect(head.text()).toContain('running');
      expect(head.text()).toContain('M');
      expect(head.text()).toContain('▤ 1');
      expect(head.get('.pending').text()).toBe('1');
    });
  });

  it('shows a running task whose agent waits on the user as waiting on you, not stuck', async () => {
    const buddy: Agent = { id: 'b', role: 'review-buddy', name: 'Review Buddy', status: 'input', task: 't3', parent: 'o' };
    const app = orchestrated({ agents: [...agents, buddy], tasks: [...tasks, task('t3', { agent: 'b', role: 'review-buddy', status: 'running', createdAt: at(6) })] });
    await flushPromises();
    expect(nodeOf(app, 't3').get('.status').text()).toBe('waiting on you');
    expect(nodeOf(app, 't3').classes()).toContain('input');
    expect(nodeOf(app, 't2').get('.status').text()).toBe('running');
  });

  it('opens a task to its thread and the artifacts its agent edited last, with a breadcrumb, and sends to that agent', async () => {
    const app = orchestrated();
    expect(app.find('.crumbs').exists()).toBe(false);
    expect(app.get('.composer .recipient-chip').text()).toBe('To: Orchestrator ▾');
    await nodeOf(app, 't2').get('.head').trigger('click');
    const node = nodeOf(app, 't2');
    expect(node.text()).toContain('Sketching');
    expect(node.get('.card').text()).toContain('v2 by Designer · created by Scoper');
    expect(app.get('.crumbs').text()).toMatch(/^←?Orchestrator\s*›\s*Designer · t2/);
    expect(app.get('.composer .recipient-chip').text()).toBe('To: Designer ▾');
    await nodeOf(app, 't1').get('.head').trigger('click');
    expect(app.get('.composer .recipient-chip').text()).toBe('To: Scoper ▾');
    await app.get('.composer textarea').setValue('one more pass');
    await app.get('form.composer').trigger('submit');
    await flushPromises();
    expect(fetchMock).toHaveBeenCalledWith('/api/workspaces/w1/agents/s/messages', expect.anything());
    await app.get('.crumbs .back').trigger('click');
    expect(app.find('.crumbs').exists()).toBe(false);
    expect(app.get('.composer .recipient-chip').text()).toBe('To: Orchestrator ▾');
  });

  it('offers Reopen on a finished task whose agent is closed, and then sends to that agent', async () => {
    const reviewer: Agent = { id: 'r', role: 'reviewer', name: 'Reviewer', status: 'idle', task: 't3', parent: 'o' };
    const closed = [...agents.map((agent) => (agent.id === 's' ? { ...agent, closed: true } : agent)), reviewer];
    const app = orchestrated({ agents: closed, tasks: [...tasks, task('t3', { agent: 'r', role: 'reviewer', status: 'failed', createdAt: at(6) })] });
    await nodeOf(app, 't2').get('.head').trigger('click');
    expect(nodeOf(app, 't2').find('.reopen').exists()).toBe(false);
    await nodeOf(app, 't1').get('.head').trigger('click');
    expect(app.get('.composer .recipient-chip').text()).toBe('To: Orchestrator ▾');
    expect(nodeOf(app, 't1').find('.reopened').exists()).toBe(false);

    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ ...closed[1], closed: false, reopened: true }), { status: 200 }));
    await nodeOf(app, 't1').get('.reopen').trigger('click');
    await flushPromises();
    expect(fetchMock).toHaveBeenCalledWith('/api/workspaces/w1/agents/s/reopen', expect.objectContaining({ method: 'POST' }));
    expect(nodeOf(app, 't1').find('.reopen').exists()).toBe(false);
    expect(nodeOf(app, 't1').get('.reopened').text()).toBe('reopened');
    expect(app.get('.composer .recipient-chip').text()).toBe('To: Scoper ▾');

    // A failed task whose agent is still open has nothing to reopen.
    await nodeOf(app, 't3').get('.head').trigger('click');
    expect(nodeOf(app, 't3').find('.reopen').exists()).toBe(false);
  });

  it('offers Reopen on a cancelled task too, and on none in an archived workspace', async () => {
    const reviewer: Agent = { id: 'r', role: 'reviewer', name: 'Reviewer', status: 'idle', task: 't3', parent: 'o', closed: true };
    const app = orchestrated({ agents: [...agents, reviewer], tasks: [...tasks, task('t3', { agent: 'r', role: 'reviewer', status: 'cancelled', createdAt: at(6) })] });
    await nodeOf(app, 't3').get('.head').trigger('click');
    expect(nodeOf(app, 't3').find('.reopen').exists()).toBe(true);
    useWorkspaces().workspaces = [{ id: 'w1', goal: 'Checkout', status: 'running', archived: true }];
    await flushPromises();
    expect(nodeOf(app, 't3').find('.reopen').exists()).toBe(false);
  });

  it("keeps a moved line on the creator's node, folded once its task is done", async () => {
    const app = orchestrated();
    await nodeOf(app, 't1').get('.head').trigger('click');
    const node = nodeOf(app, 't1');
    expect(node.findAll('.card b').map((b) => b.text())).toEqual(['Notes']);
    expect(node.get('.fold').text()).toBe('↗ 1 moved');
    await node.get('.fold').trigger('click');
    expect(node.get('.moved').text()).toBe('↗ Scope moved to Designer · t2');
  });

  it('opens an artifact from its card beside the timeline', async () => {
    const app = orchestrated();
    await openPin(app);
    await nodeOf(app, 'orchestrator').get('.card').trigger('click');
    expect(useArtifacts().currentId).toBe('a1');
    expect(app.get('.view .bar').text()).toContain('Plan');
  });

  it('shrinks the timeline to a rail of status dots under ⤢, and a dot shrinks the sheet and opens its node', async () => {
    const app = orchestrated();
    await openPin(app);
    await nodeOf(app, 'orchestrator').get('.card').trigger('click');
    await app.get('[aria-label="Expand"]').trigger('click');
    const dots = app.findAll('.rail .spot');
    expect(dots.map((dot) => dot.attributes('aria-label'))).toEqual(['Orchestrator', 'Scoper · t1: Task t1', 'Designer · t2: Task t2']);
    expect(app.get('.timeline').attributes('style')).toContain('display: none');
    await dots[2]!.trigger('click');
    expect(app.find('.rail').exists()).toBe(false);
    expect(app.get('.timeline').attributes('style') ?? '').not.toContain('display: none');
    expect(useTasks().selectedId).toBe('t2');
    expect(useArtifacts().currentId).toBe('a1');
  });

  it('marks size and cost to drop out beside the sheet', async () => {
    const app = orchestrated();
    expect(app.get('.timeline').classes()).not.toContain('beside');
    expect(nodeOf(app, 't2').get('.pill.wide-only').text()).toBe('M');
    await openPin(app);
    await nodeOf(app, 'orchestrator').get('.card').trigger('click');
    expect(app.get('.timeline').classes()).toContain('beside');
  });

  it('shows what is held for a running agent in its thread', async () => {
    const app = orchestrated();
    useAgents().setHeld([{ id: 'h1', agent: 'd', at: at(6), kind: 'message', text: 'and the footer' }]);
    await nodeOf(app, 't2').get('.head').trigger('click');
    expect(nodeOf(app, 't2').get('.held').text()).toContain('Held');
    expect(nodeOf(app, 't2').get('.held').text()).toContain('and the footer');
  });

  it('folds the done tasks into one row at 20 tasks, and unfolds it', async () => {
    const many = Array.from({ length: 19 }, (_, i) => task(`d${i}`, { status: 'done', createdAt: at(10 + i) }));
    const app = orchestrated({ tasks: [...many, task('r1', { status: 'running', createdAt: at(40) })] });
    const fold = app.get('.spine > .fold');
    expect(fold.text()).toContain('19 done');
    expect(app.findAll('.spine .node')).toHaveLength(1);
    await fold.trigger('click');
    expect(app.findAll('.spine .node')).toHaveLength(20);
  });
});

describe('an orchestrated workspace opened by name', () => {
  it('waits for the first message, which becomes the goal and starts the orchestrator', async () => {
    const started: Agent = { id: 'o', role: 'orchestrator', name: 'Orchestrator', status: 'running' };
    fetchMock.mockImplementation(async (path: string) => {
      if (path === '/api/workspaces/w1/begin') return new Response(JSON.stringify(started), { status: 201 });
      if (path === '/api/workspaces') return new Response(JSON.stringify([{ id: 'w1', goal: 'Ship paging', title: 'Paging', status: 'running' }]));
      throw new Error(`Unexpected ${path}`);
    });
    const app = orchestrated({ agents: [], tasks: [] });
    useWorkspaces().workspaces = [{ id: 'w1', goal: '', title: 'Paging', status: 'idle' }];
    await flushPromises();
    expect(app.text()).toContain('Your first message becomes its goal and starts the orchestrator.');
    expect(app.find('button.add').exists()).toBe(false);
    const box = app.get('textarea[aria-label="Message"]');
    expect(box.attributes('disabled')).toBeUndefined();
    await box.setValue('Ship paging');
    await app.get('form.composer').trigger('submit');
    await flushPromises();
    const [path, init] = fetchMock.mock.calls.find(([p]) => p === '/api/workspaces/w1/begin')!;
    expect(path).toBe('/api/workspaces/w1/begin');
    expect(JSON.parse(String(init.body))).toEqual({ goal: 'Ship paging' });
    expect(useAgents().agents.map((a) => a.id)).toEqual(['o']);
    expect(app.find('[data-node="orchestrator"]').exists()).toBe(true);
  });
});
