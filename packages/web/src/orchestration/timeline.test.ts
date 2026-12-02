import type { Task } from '@drums/protocol';
import { describe, expect, it } from 'vitest';
import { timelineScale } from './timeline';

const T0 = Date.UTC(2026, 0, 1, 12, 0);
const at = (minutes: number) => new Date(T0 + minutes * 60_000).toISOString();
const task = (id: string, over: Partial<Task>): Task => ({ id, by: 'o', role: 'coder', title: id, instruction: 'x', status: 'queued', createdAt: at(0), ...over });

describe('timelineScale', () => {
  it('is empty without tasks', () => {
    expect(timelineScale([], new Date(T0)).lanes).toEqual([]);
  });

  it('places queued and running bars on one axis from the first task to now', () => {
    const tasks = [
      task('t1', { status: 'done', startedAt: at(0), endedAt: at(50) }),
      task('t2', { status: 'running', createdAt: at(25), startedAt: at(50) }),
      task('t3', { status: 'queued', createdAt: at(75) }),
    ];
    const { lanes, now } = timelineScale(tasks, new Date(T0 + 100 * 60_000));
    expect(now).toBe(100);
    expect(lanes[0]).toEqual({ id: 't1', title: 't1', status: 'done', run: { left: 0, width: 50 } });
    expect(lanes[1]).toMatchObject({ queued: { left: 25, width: 25 }, run: { left: 50, width: 50 } });
    expect(lanes[2]).toMatchObject({ queued: { left: 75, width: 25 } });
    expect(lanes[2]).not.toHaveProperty('run');
  });

  it('grows running lanes with now', () => {
    const tasks = [task('t1', { status: 'running', startedAt: at(0) })];
    expect(timelineScale(tasks, new Date(T0 + 10 * 60_000)).lanes[0]!.run).toEqual({ left: 0, width: 100 });
    const later = timelineScale([task('t0', { status: 'done', startedAt: at(0), endedAt: at(1) }), ...tasks], new Date(T0 + 20 * 60_000));
    expect(later.lanes[1]!.run!.width).toBe(100);
  });

  it('ends the wait of a task cancelled before it started', () => {
    const tasks = [task('t1', { status: 'cancelled', endedAt: at(30) })];
    expect(timelineScale(tasks, new Date(T0 + 60 * 60_000)).lanes[0]!.queued).toEqual({ left: 0, width: 50 });
  });
});
