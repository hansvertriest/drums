import type { StatusMark, Task, TurnRecord } from '@drums/protocol';
import { describe, expect, it } from 'vitest';
import { BUCKET_MS, computeMetrics, MAX_BUCKETS } from './metrics.js';

const T0 = Date.UTC(2026, 0, 1, 12, 0, 0);
const at = (minutes: number) => new Date(T0 + minutes * 60_000).toISOString();
const now = new Date(T0 + 120 * 60_000);

let next = 0;
const task = (over: Partial<Task>): Task => ({
  id: `t${++next}`,
  by: 'orch',
  role: 'coder',
  title: 'Work',
  instruction: 'Do it',
  status: 'queued',
  createdAt: at(0),
  ...over,
});
const turn = (over: Partial<TurnRecord>): TurnRecord => ({ seq: 1, agent: 'a1', role: 'coder', startedAt: at(0), endedAt: at(1), outcome: 'success', ...over });
const mark = (agent: string, status: StatusMark['status'], minutes: number, seq = 1): StatusMark => ({ seq, agent, status, at: at(minutes) });
const usage = (costUsd: number, inputTokens: number) => ({ costUsd, inputTokens, outputTokens: 10, cacheReadTokens: 100, cacheCreationTokens: 1, durationMs: 1000, numTurns: 1 });

describe('computeMetrics', () => {
  it('is all zeroes and absences with nothing recorded', () => {
    expect(computeMetrics({ turns: [], tasks: [], marks: [], now })).toEqual({
      at: now.toISOString(),
      tasks: { total: 0, queued: 0, running: 0, waiting: 0, done: 0, failed: 0, cancelled: 0 },
      waitingOnYouMs: 0,
      usage: { costUsd: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, turns: 0 },
      series: { bucketMs: BUCKET_MS, done: [] },
      byRole: [],
      byAgent: [],
      byTask: [],
      reworkCount: 0,
    });
  });

  it('measures cycle time over done tasks and throughput since the first task started', () => {
    const tasks = [
      task({ status: 'done', startedAt: at(0), endedAt: at(20) }),
      task({ status: 'done', startedAt: at(10), endedAt: at(50) }),
      task({ status: 'running', startedAt: at(60) }),
      task({ status: 'queued' }),
    ];
    const metrics = computeMetrics({ turns: [], tasks, marks: [], now });
    expect(metrics.avgCycleMs).toBe(30 * 60_000);
    // Two done in the two hours since the first start.
    expect(metrics.throughputPerHour).toBe(1);
    expect(metrics.tasks).toMatchObject({ total: 4, done: 2, running: 1, queued: 1 });
  });

  it.each([
    ['one agent waits once', [mark('a', 'input', 10), mark('a', 'running', 25, 2)], 15],
    ['a wait still open lasts until now', [mark('a', 'input', 100)], 20],
    ['overlapping waits by two agents count once', [mark('a', 'input', 10), mark('b', 'input', 20), mark('a', 'running', 30, 2), mark('b', 'review', 40, 2)], 30],
    ['separate waits add up', [mark('a', 'input', 10), mark('a', 'running', 20, 2), mark('b', 'input', 30), mark('b', 'idle', 35, 2)], 15],
    ['other statuses are no wait', [mark('a', 'running', 0), mark('a', 'review', 10, 2), mark('a', 'idle', 20, 3)], 0],
    ['marks out of order are sorted by time', [mark('a', 'running', 25, 2), mark('a', 'input', 10, 1)], 15],
  ])('waiting on you: %s', (_name, marks, minutes) => {
    expect(computeMetrics({ turns: [], tasks: [], marks, now }).waitingOnYouMs).toBe(minutes * 60_000);
  });

  it('counts a failed and then retried task as rework', () => {
    const failed = task({ status: 'failed', startedAt: at(0), endedAt: at(10), failure: 'tests' });
    const retry = task({ status: 'done', startedAt: at(11), endedAt: at(30), retryOf: failed.id });
    const metrics = computeMetrics({ turns: [], tasks: [failed, retry], marks: [], now });
    expect(metrics.reworkCount).toBe(1);
    expect(metrics.tasks).toMatchObject({ failed: 1, done: 1 });
    expect(metrics.avgCycleMs).toBe(19 * 60_000);
  });

  it('adds up usage, counting turns without usage as turns', () => {
    const turns = [turn({ usage: usage(0.5, 100) }), turn({ seq: 2, usage: usage(0.25, 50) }), turn({ seq: 3, outcome: 'stopped' })];
    expect(computeMetrics({ turns, tasks: [], marks: [], now }).usage).toEqual({
      costUsd: 0.75,
      inputTokens: 150,
      outputTokens: 20,
      cacheReadTokens: 200,
      cacheCreationTokens: 2,
      turns: 3,
    });
  });

  it('splits tasks and usage by role, and usage by agent', () => {
    const tasks = [task({ role: 'coder', status: 'done', startedAt: at(0), endedAt: at(10) }), task({ role: 'reviewer', status: 'running', startedAt: at(5) })];
    const turns = [
      turn({ agent: 'c1', role: 'coder', usage: usage(1, 10) }),
      turn({ agent: 'o', role: 'orchestrator', usage: usage(2, 20) }),
      turn({ agent: 'c1', role: 'coder', usage: usage(1, 10) }),
    ];
    const metrics = computeMetrics({ turns, tasks, marks: [], now });
    expect(metrics.byRole.map(({ role, tasksDone, tasksTotal, avgCycleMs, usage: u }) => [role, tasksDone, tasksTotal, avgCycleMs, u.costUsd])).toEqual([
      ['coder', 1, 1, 10 * 60_000, 2],
      ['orchestrator', 0, 0, undefined, 2],
      ['reviewer', 0, 1, undefined, 0],
    ]);
    expect(metrics.byAgent.map(({ agent, role, usage: u }) => [agent, role, u.turns])).toEqual([
      ['c1', 'coder', 2],
      ['o', 'orchestrator', 1],
    ]);
  });

  it('buckets done tasks every ten minutes, from the first done up to now', () => {
    const tasks = [
      task({ status: 'done', startedAt: at(0), endedAt: at(95) }),
      task({ status: 'done', startedAt: at(0), endedAt: at(99) }),
      task({ status: 'done', startedAt: at(0), endedAt: at(115) }),
    ];
    const { series } = computeMetrics({ turns: [], tasks, marks: [], now });
    expect(series.done).toEqual([
      { start: at(90), count: 2 },
      { start: at(100), count: 0 },
      { start: at(110), count: 1 },
      { start: at(120), count: 0 },
    ]);
  });

  it('charts at most a day of buckets', () => {
    const later = new Date(T0 + 3 * 24 * 60 * 60_000);
    const { series } = computeMetrics({ turns: [], tasks: [task({ status: 'done', startedAt: at(0), endedAt: at(5) })], marks: [], now: later });
    expect(series.done).toHaveLength(MAX_BUCKETS);
    expect(series.done.every((bucket) => bucket.count === 0)).toBe(true);
  });

  it('is deterministic for a fixed now', () => {
    const input = { turns: [turn({ usage: usage(1, 1) })], tasks: [task({ status: 'done', startedAt: at(0), endedAt: at(9) })], marks: [mark('a', 'input', 3)], now };
    expect(computeMetrics(input)).toEqual(computeMetrics(input));
  });
});
