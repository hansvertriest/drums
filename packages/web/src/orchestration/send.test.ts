import type { Agent, Answer, Artifact, HeldMessage, MapState } from '@drums/protocol';
import { describe, expect, it } from 'vitest';
import { collectInbox } from './inbox';
import { deliveryOf, groupSend, sendCount, type SendInput } from './send';

const at = '2026-01-01T12:00:00.000Z';
const artifact = (id: string, by: string[]): Artifact => ({
  id,
  title: `T ${id}`,
  kind: 'html',
  createdAt: at,
  renderer: 'html',
  versions: by.map((agent, i) => ({ version: i + 1, by: agent, note: '', at })),
});
const answer: Answer = { name: 'q', label: 'Q', value: 'yes' };
const repo = (name: string, pendingComments: number): MapState['repos'][number] => ({ name, base: 'main', files: 1, additions: 1, deletions: 0, pendingComments });
const agent = (id: string, over: Partial<Agent> = {}): Agent => ({ id, role: 'coder', name: id, status: 'idle', ...over });

const input = (over: Partial<SendInput> = {}): SendInput => ({
  artifacts: [artifact('a1', ['scoper', 'designer']), artifact('a2', ['scoper']), artifact('a3', ['designer'])],
  pendingFor: (id) => (id === 'a3' ? [] : [answer]),
  repos: [repo('web', 2), repo('api', 0)],
  commentsTo: 'coder',
  held: [],
  recipients: {},
  ...over,
});

describe('groupSend', () => {
  it('groups pending answers by latest editor, then code comments with the Coder', () => {
    const groups = groupSend(input());
    expect(groups.map((g) => [g.key, g.to, g.changed, g.items.map((i) => i.artifact.id), g.repos])).toEqual([
      ['designer', 'designer', false, ['a1'], []],
      ['scoper', 'scoper', false, ['a2'], []],
      ['coder', 'coder', false, [], [{ name: 'web', comments: 2 }]],
    ]);
    expect(sendCount(groups)).toBe(4);
  });

  it('shows the recipient the user picked as changed, per group', () => {
    const groups = groupSend(input({ recipients: { coder: 'reviewer' } }));
    expect(groups.find((g) => g.key === 'coder')).toMatchObject({ to: 'reviewer', changed: true });
    expect(groups.find((g) => g.key === 'designer')).toMatchObject({ to: 'designer', changed: false });
  });

  it('leaves out what a held Send already carries', () => {
    const held: HeldMessage[] = [{ id: 'h1', agent: 'designer', at, kind: 'feedback', items: [{ artifact: 'a1', version: 2 }], repos: ['web'] }];
    expect(groupSend(input({ held })).map((g) => g.key)).toEqual(['scoper']);
  });
});

describe('deliveryOf', () => {
  it('holds for a running agent, resumes a finished task agent, and sends at once otherwise', () => {
    expect(deliveryOf({ status: 'running' })).toBe('held');
    expect(deliveryOf({ status: 'review', task: 't1' })).toBe('resume');
    expect(deliveryOf({ status: 'idle' })).toBe('now');
    expect(deliveryOf({ status: 'input', task: 't1' })).toBe('now');
  });
});

describe('collectInbox', () => {
  it('lists gates, permissions, questions and unsent work, in that order', () => {
    const agents = [agent('orch'), agent('designer', { status: 'input', task: 't2' }), agent('coder', { status: 'running', task: 't3' }), agent('scoper', { task: 't1' })];
    const permissions = [
      { id: 'p1', agent: 'orch', tool: 'gate', title: 'Plan', detail: '', at, status: 'pending' as const, gate: { kind: 'plan' as const } },
      { id: 'p2', agent: 'coder', tool: 'Bash', title: 'Run', detail: 'ls', at, status: 'pending' as const },
      { id: 'p3', agent: 'coder', tool: 'Bash', title: 'Old', detail: 'ls', at, status: 'allowed' as const },
    ];
    const posts = [
      { seq: 1, agent: 'designer', at, kind: 'version' as const, title: 'v', message: '', artifact: 'a1', version: 2 },
      { seq: 2, agent: 'designer', at, kind: 'note' as const, title: 'Which layout?', message: '' },
    ];
    const items = collectInbox({ agents, tasks: [], permissions, posts, send: groupSend(input()) });
    expect(items.map((i) => [i.kind, i.agent, i.task])).toEqual([
      ['gate', 'orch', undefined],
      ['permission', 'coder', 't3'],
      ['question', 'designer', 't2'],
      ['answers', 'designer', 't2'],
      ['answers', 'scoper', 't1'],
      ['comments', 'coder', 't3'],
    ]);
    expect(items[2]).toMatchObject({ text: 'Which layout?', artifact: 'a1' });
  });

  it('asks once for an agent whose question waits on a permission row', () => {
    const agents = [agent('coder', { status: 'input', task: 't3' })];
    const permissions = [{ id: 'p2', agent: 'coder', tool: 'Bash', title: 'Run', detail: 'ls', at, status: 'pending' as const }];
    expect(collectInbox({ agents, tasks: [], permissions, posts: [], send: [] }).map((i) => i.kind)).toEqual(['permission']);
  });

  it('leaves out a question a task agent asked the Orchestrator', () => {
    const agents = [agent('orch'), agent('reviewer', { status: 'review', task: 't24' })];
    const tasks = [{ id: 't24', by: 'orch', title: 'Review', role: 'reviewer', instruction: 'x', status: 'waiting' as const, waitingFor: { kind: 'question' as const }, agent: 'reviewer', createdAt: at }];
    const posts = [{ seq: 1, agent: 'reviewer', at, kind: 'note' as const, title: 'Asked', message: 'Which widths?' }];
    expect(collectInbox({ agents, tasks, permissions: [], posts, send: [] })).toEqual([]);
  });

  it('shows the question a request_input note carries, not its "Needs input" title', () => {
    const agents = [agent('designer', { status: 'input' })];
    const posts = [{ seq: 1, agent: 'designer', at, kind: 'note' as const, title: 'Needs input', message: 'Which layout do you want?' }];
    expect(collectInbox({ agents, tasks: [], permissions: [], posts, send: [] })[0]).toMatchObject({ kind: 'question', text: 'Which layout do you want?' });
  });
});
