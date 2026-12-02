import type { Task } from '@drums/protocol';
import { describe, expect, it } from 'vitest';
import { checkBudget, minutesSince, retryDepth } from './guards.js';

const task = (id: string, over: Partial<Task> = {}): Task => ({ id, by: 'o', role: 'coder', title: 't', instruction: 'i', status: 'failed', createdAt: '2026-01-01T00:00:00.000Z', ...over });

describe('checkBudget', () => {
  const spent = { costUsd: 4, minutes: 30, tasks: 3 };

  it.each([
    ['no budget', undefined, 0, undefined],
    ['under every limit', { costUsd: 10, minutes: 60, tasks: 10 }, 0, undefined],
    ['at the cost limit', { costUsd: 4 }, 0, 'it has spent $4.00 of $4.00'],
    ['past the minutes', { minutes: 20 }, 0, 'it has run 30 of 20 minutes'],
    ['at the task count', { tasks: 3 }, 0, 'it has delegated 3 of 3 tasks'],
    ['let past once: a quarter more', { costUsd: 4 }, 1, undefined],
    ['let past once, and past that too', { costUsd: 3 }, 1, 'it has spent $4.00 of $3.75'],
  ] as const)('%s', (_name, budget, lifts, expected) => {
    expect(checkBudget(spent, budget, lifts)).toBe(expected);
  });
});

describe('retryDepth', () => {
  it('counts the failed tasks before this one in its chain', () => {
    const tasks = [task('t1'), task('t2', { retryOf: 't1' }), task('t3', { retryOf: 't2' }), task('t4')];
    expect(['t1', 't2', 't3', 't4'].map((id) => retryDepth(tasks, id))).toEqual([0, 1, 2, 0]);
  });
});

describe('minutesSince', () => {
  it('is 0 before any task started', () => {
    expect(minutesSince([task('t1', { status: 'queued' })], new Date())).toBe(0);
  });

  it('counts from the first start', () => {
    const tasks = [task('t1', { startedAt: '2026-01-01T00:10:00.000Z' }), task('t2', { startedAt: '2026-01-01T00:05:00.000Z' })];
    expect(minutesSince(tasks, new Date('2026-01-01T00:35:00.000Z'))).toBe(30);
  });
});
