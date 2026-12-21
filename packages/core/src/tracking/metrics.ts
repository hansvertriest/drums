/** @mechanic tracking */
import type { RoleId, StatusMark, Task, TurnRecord, UsageTotals, WorkspaceMetrics } from '@drums/protocol';
import { spansIn, unionLength } from './intervals.js';
import { usageByTask } from './task-usage.js';

export const BUCKET_MS = 10 * 60 * 1000;
/** A day of buckets: older done tasks still count in the totals, just not in the chart. */
export const MAX_BUCKETS = 144;
const HOUR_MS = 60 * 60 * 1000;

export interface MetricsInput {
  turns: readonly TurnRecord[];
  tasks: readonly Task[];
  marks: readonly StatusMark[];
  now: Date;
}

export const emptyUsage = (): UsageTotals => ({ costUsd: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, turns: 0 });

/** One more turn in the totals, with what it cost if known. One-off sessions sum their cost with this too. */
export function addUsage(totals: UsageTotals, turn: Pick<TurnRecord, 'usage'>): UsageTotals {
  const usage = turn.usage;
  return {
    costUsd: totals.costUsd + (usage?.costUsd ?? 0),
    inputTokens: totals.inputTokens + (usage?.inputTokens ?? 0),
    outputTokens: totals.outputTokens + (usage?.outputTokens ?? 0),
    cacheReadTokens: totals.cacheReadTokens + (usage?.cacheReadTokens ?? 0),
    cacheCreationTokens: totals.cacheCreationTokens + (usage?.cacheCreationTokens ?? 0),
    turns: totals.turns + 1,
  };
}

const sumUsage = (turns: readonly TurnRecord[]) => turns.reduce(addUsage, emptyUsage());

const cycleMs = (task: Task) => (task.startedAt && task.endedAt ? Date.parse(task.endedAt) - Date.parse(task.startedAt) : undefined);

function averageCycle(tasks: readonly Task[]): number | undefined {
  const cycles = tasks.filter((task) => task.status === 'done').flatMap((task) => cycleMs(task) ?? []);
  return cycles.length > 0 ? cycles.reduce((a, b) => a + b, 0) / cycles.length : undefined;
}

function throughput(tasks: readonly Task[], now: number): number | undefined {
  const starts = tasks.flatMap((task) => (task.startedAt ? [Date.parse(task.startedAt)] : []));
  if (starts.length === 0) return undefined;
  const hours = (now - Math.min(...starts)) / HOUR_MS;
  const done = tasks.filter((task) => task.status === 'done').length;
  return hours > 0 ? done / hours : undefined;
}

function series(tasks: readonly Task[], now: number): WorkspaceMetrics['series'] {
  const ends = tasks.flatMap((task) => (task.status === 'done' && task.endedAt ? [Date.parse(task.endedAt)] : []));
  if (ends.length === 0) return { bucketMs: BUCKET_MS, done: [] };
  const bucketOf = (time: number) => Math.floor(time / BUCKET_MS) * BUCKET_MS;
  const last = bucketOf(now);
  const first = Math.max(bucketOf(Math.min(...ends)), last - (MAX_BUCKETS - 1) * BUCKET_MS);
  const done = [];
  for (let start = first; start <= last; start += BUCKET_MS) {
    done.push({ start: new Date(start).toISOString(), count: ends.filter((end) => bucketOf(end) === start).length });
  }
  return { bucketMs: BUCKET_MS, done };
}

function byRole(tasks: readonly Task[], turns: readonly TurnRecord[]): WorkspaceMetrics['byRole'] {
  const roles = [...new Set<RoleId>([...tasks.map((task) => task.role), ...turns.map((turn) => turn.role)])].sort();
  return roles.map((role) => {
    const own = tasks.filter((task) => task.role === role);
    const avgCycleMs = averageCycle(own);
    return {
      role,
      tasksDone: own.filter((task) => task.status === 'done').length,
      tasksTotal: own.length,
      ...(avgCycleMs === undefined ? {} : { avgCycleMs }),
      usage: sumUsage(turns.filter((turn) => turn.role === role)),
    };
  });
}

function byAgent(turns: readonly TurnRecord[]): WorkspaceMetrics['byAgent'] {
  const agents = new Map<string, TurnRecord[]>();
  for (const turn of turns) agents.set(turn.agent, [...(agents.get(turn.agent) ?? []), turn]);
  return [...agents.entries()].map(([agent, own]) => ({ agent, role: own.at(-1)!.role, usage: sumUsage(own) }));
}

/** Every metric of a workspace, from its raw records. Pure: the same input and `now` give the same answer. */
export function computeMetrics({ turns, tasks, marks, now }: MetricsInput): WorkspaceMetrics {
  const time = now.getTime();
  const count = (status: Task['status']) => tasks.filter((task) => task.status === status).length;
  const perHour = throughput(tasks, time);
  const avgCycleMs = averageCycle(tasks);
  return {
    at: now.toISOString(),
    tasks: {
      total: tasks.length,
      queued: count('queued'),
      running: count('running'),
      waiting: count('waiting'),
      done: count('done'),
      failed: count('failed'),
      cancelled: count('cancelled'),
    },
    ...(perHour === undefined ? {} : { throughputPerHour: perHour }),
    ...(avgCycleMs === undefined ? {} : { avgCycleMs }),
    waitingOnYouMs: unionLength(spansIn(marks, 'input', time)),
    usage: sumUsage(turns),
    series: series(tasks, time),
    byRole: byRole(tasks, turns),
    byAgent: byAgent(turns),
    byTask: usageByTask(turns, tasks, now),
    reworkCount: tasks.filter((task) => task.retryOf !== undefined).length,
  };
}
