import type { Artifact, Task } from '@drums/protocol';
import { describe, expect, it } from 'vitest';
import { buildTimeline, foldsMoved, groupByLatestEditor } from './timeline';

const T0 = Date.UTC(2026, 0, 1, 12, 0);
const at = (minutes: number) => new Date(T0 + minutes * 60_000).toISOString();
const task = (id: string, over: Partial<Task> = {}): Task => ({ id, by: 'o', role: 'coder', title: id, instruction: 'x', status: 'queued', createdAt: at(0), ...over });
const artifact = (id: string, by: string[]): Artifact => ({
  id,
  title: id,
  kind: 'html',
  createdAt: at(0),
  renderer: 'html',
  versions: by.map((agent, i) => ({ version: i + 1, by: agent, note: '', at: at(i) })),
});
const message = (minutes: number) => ({ at: at(minutes), id: `m${minutes}` });

describe('groupByLatestEditor', () => {
  it('puts a card on the latest editor, and a moved line on the creator', () => {
    const nodes = groupByLatestEditor([artifact('a1', ['scoper', 'designer']), artifact('a2', ['scoper'])]);
    expect(nodes.get('designer')!.cards.map((card) => [card.artifact.id, card.latest.version, card.createdBy])).toEqual([['a1', 2, 'scoper']]);
    expect(nodes.get('designer')!.moved).toEqual([]);
    expect(nodes.get('scoper')!.cards.map((card) => card.artifact.id)).toEqual(['a2']);
    expect(nodes.get('scoper')!.moved.map((line) => [line.artifact.id, line.to])).toEqual([['a1', 'designer']]);
  });

  it('moves a card back when its creator edits it again, without a moved line', () => {
    const nodes = groupByLatestEditor([artifact('a1', ['scoper', 'designer', 'scoper'])]);
    expect(nodes.get('scoper')).toMatchObject({ cards: [{ createdBy: 'scoper' }], moved: [] });
    expect(nodes.has('designer')).toBe(false);
  });

  it('skips an artifact without versions', () => {
    expect(groupByLatestEditor([artifact('a1', [])]).size).toBe(0);
  });
});

describe('foldsMoved', () => {
  it('folds once the task is finished', () => {
    expect(foldsMoved(task('t1', { status: 'done' }))).toBe(true);
    expect(foldsMoved(task('t1', { status: 'running' }))).toBe(false);
    expect(foldsMoved(undefined)).toBe(false);
  });
});

describe('buildTimeline', () => {
  it('mixes messages and tasks oldest first, unfolded below 20 tasks', () => {
    const tasks = [task('t1', { createdAt: at(2), status: 'done' }), task('t2', { createdAt: at(4) })];
    const timeline = buildTimeline(tasks, [message(1), message(3)]);
    expect(timeline.fold).toBeUndefined();
    expect(timeline.entries.map((entry) => (entry.kind === 'task' ? entry.task.id : entry.message.id))).toEqual(['m1', 't1', 'm3', 't2']);
  });

  it('folds finished tasks and the messages before the first open task at 20 tasks', () => {
    const done = Array.from({ length: 18 }, (_, i) => task(`d${i}`, { createdAt: at(10 + i), status: i === 3 ? 'failed' : 'done' }));
    const tasks = [...done, task('r1', { createdAt: at(30), status: 'running' }), task('d18', { createdAt: at(40), status: 'done' }), task('q1', { createdAt: at(50) })];
    const timeline = buildTimeline(tasks, [message(1), message(35), message(45)]);
    expect(timeline.fold!.tasks.map((t) => t.id)).toEqual([...done.map((t) => t.id), 'd18']);
    expect(timeline.fold!.messages.map((m) => m.id)).toEqual(['m1']);
    expect(timeline.entries.map((entry) => (entry.kind === 'task' ? entry.task.id : entry.message.id))).toEqual(['r1', 'm35', 'm45', 'q1']);
  });

  it('keeps the messages after the last task when every task is finished', () => {
    const tasks = Array.from({ length: 20 }, (_, i) => task(`d${i}`, { createdAt: at(10 + i), status: 'done' }));
    const timeline = buildTimeline(tasks, [message(1), message(60)]);
    expect(timeline.fold!.tasks).toHaveLength(20);
    expect(timeline.fold!.messages.map((m) => m.id)).toEqual(['m1']);
    expect(timeline.entries.map((entry) => entry.kind === 'message' && entry.message.id)).toEqual(['m60']);
  });

  it('never folds running, waiting or queued tasks', () => {
    const tasks = Array.from({ length: 20 }, (_, i) => task(`t${i}`, { createdAt: at(i), status: (['running', 'waiting', 'queued'] as const)[i % 3] }));
    const timeline = buildTimeline(tasks, []);
    expect(timeline.fold!.tasks).toEqual([]);
    expect(timeline.entries).toHaveLength(20);
  });
});
