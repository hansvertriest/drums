import type { Task, TaskStatus } from '@drums/protocol';
import { describe, expect, it } from 'vitest';
import { nextToStart } from './scheduler.js';

let n = 0;
const task = (status: TaskStatus, role = 'reviewer', over: Partial<Task> = {}): Task => {
  n += 1;
  return { id: `t${n}`, by: 'o', role, title: 'x', instruction: 'y', status, createdAt: new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString(), ...over };
};
const limits = { maxParallel: 3, exclusive: (role: string) => role === 'coder' };

describe('nextToStart', () => {
  /** Expected as positions in the list, so the cases don't depend on ids. */
  it.each<[string, () => Task[], number[]]>([
    ['nothing queued', () => [task('running')], []],
    ['fills free slots oldest first', () => [task('running'), task('queued'), task('queued'), task('queued')], [1, 2]],
    ['starts nothing when full', () => [task('running'), task('running'), task('running'), task('queued')], []],
    ['final and waiting tasks take no slot', () => [task('done'), task('failed'), task('waiting'), task('queued'), task('queued'), task('queued'), task('queued')], [3, 4, 5]],
    ['one exclusive role at a time, others go past it', () => [task('queued', 'coder'), task('queued', 'coder'), task('queued')], [0, 2]],
    ['an exclusive task waits while one waits on an answer', () => [task('waiting', 'coder'), task('queued', 'coder')], []],
  ])('%s', (_name, make, expected) => {
    const tasks = make();
    expect(nextToStart(tasks, limits)).toEqual(expected.map((i) => tasks[i]!.id));
  });

  it('frees the slot of a task that only waits on its subtasks', () => {
    const parent = task('running', 'reviewer', { id: 'p1' });
    const tasks = [parent, task('running'), task('running'), task('queued', 'researcher', { parent: 'p1' })];
    expect(nextToStart(tasks, limits)).toEqual([tasks[3]!.id]);
  });
});
