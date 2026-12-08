import type { Task, TurnRecord } from '@drums/protocol';
import { describe, expect, it } from 'vitest';
import { taskUpdate } from '../orchestration/task-messages.js';
import { usageByTask } from './task-usage.js';

const at = (minutes: number) => new Date(Date.UTC(2026, 0, 1, 12, minutes)).toISOString();
const task = (id: string, over: Partial<Task> = {}): Task => ({ id, by: 'o', role: 'coder', title: `Task ${id}`, instruction: 'x', status: 'running', createdAt: at(0), ...over });
const turn = (taskId: string | undefined, costUsd: number, numTurns: number, input: number): TurnRecord => ({
  seq: 1,
  agent: 'a',
  role: 'coder',
  startedAt: at(0),
  endedAt: at(1),
  outcome: 'success',
  ...(taskId ? { task: taskId } : {}),
  usage: { costUsd, inputTokens: input, outputTokens: 5, cacheReadTokens: input * 9, cacheCreationTokens: 0, durationMs: 1000, numTurns },
});

describe('usageByTask', () => {
  it("adds up each task's turns, and only its own", () => {
    const tasks = [task('t1', { startedAt: at(0), endedAt: at(12), status: 'done' }), task('t2', { startedAt: at(10) }), task('t3', { status: 'queued' })];
    const turns = [turn('t1', 0.5, 20, 1000), turn('t1', 0.7, 34, 2000), turn('t2', 0.1, 4, 500), turn(undefined, 9, 99, 9)];
    expect(usageByTask(turns, tasks, new Date(at(15)))).toEqual([
      { task: 't1', costUsd: 1.2, calls: 54, avgContext: Math.round((10_000 + 20_000) / 54), durationMs: 12 * 60_000 },
      { task: 't2', costUsd: 0.1, calls: 4, avgContext: 1250, durationMs: 5 * 60_000 },
      { task: 't3', costUsd: 0, calls: 0, avgContext: 0, durationMs: 0 },
    ]);
  });

  it('counts turns without usage as no calls', () => {
    const turns: TurnRecord[] = [{ ...turn('t1', 0, 0, 0), usage: undefined }];
    expect(usageByTask(turns, [task('t1')], new Date(at(1)))[0]).toMatchObject({ calls: 0, costUsd: 0, avgContext: 0 });
  });
});

describe('the task update', () => {
  it('says in one short attribute what the task cost', () => {
    const update = taskUpdate(task('t1', { status: 'done' }), 'Paging works.', { task: 't1', costUsd: 1.2, calls: 54, avgContext: 38_400, durationMs: 12 * 60_000 });
    expect(update).toMatchInlineSnapshot(`
      "<drums-task-update id="t1" status="done" title="Task t1" usage="cost $1.20 · 54 calls · 38k context/call · 12m">
      Paging works.
      </drums-task-update>"
    `);
  });
});
