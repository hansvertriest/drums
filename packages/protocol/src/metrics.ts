import { z } from 'zod';
import { AgentStatus } from './agent.js';
import { AgentId, RoleId } from './ids.js';
import { TaskId } from './task.js';

const Count = z.number().int().nonnegative();
const Ms = z.number().nonnegative();

/** An agent's status changed. The marks are what "time waiting on you" is measured from. */
export const StatusMark = z.object({
  seq: z.number().int().positive(),
  agent: AgentId,
  status: AgentStatus,
  at: z.iso.datetime(),
});
export type StatusMark = z.infer<typeof StatusMark>;
export type StatusMarkDraft = Omit<StatusMark, 'seq'>;

export const UsageTotals = z.object({
  costUsd: z.number().nonnegative(),
  inputTokens: Count,
  outputTokens: Count,
  cacheReadTokens: Count,
  cacheCreationTokens: Count,
  /** Turns recorded, with or without usage. */
  turns: Count,
});
export type UsageTotals = z.infer<typeof UsageTotals>;

/** What one task cost: model calls, the tokens each call read on average, and how long it took. */
export const TaskUsage = z.object({
  task: TaskId,
  costUsd: z.number().nonnegative(),
  calls: Count,
  avgContext: Count,
  durationMs: Ms,
});
export type TaskUsage = z.infer<typeof TaskUsage>;

/**
 * Every figure the UI shows about a workspace's efficiency, computed in core. The web only formats these.
 * - Cycle time: `endedAt − startedAt` of done tasks.
 * - Throughput: done tasks per hour since the first task started.
 * - Waiting on you: the time at least one agent was in `input`.
 * - Rework: tasks that retry a failed one.
 */
export const WorkspaceMetrics = z.object({
  /** When these were computed. */
  at: z.iso.datetime(),
  tasks: z.object({ total: Count, queued: Count, running: Count, waiting: Count, done: Count, failed: Count, cancelled: Count }),
  /** Absent until a task has started. */
  throughputPerHour: z.number().nonnegative().optional(),
  /** Absent until a task is done. */
  avgCycleMs: Ms.optional(),
  waitingOnYouMs: Ms,
  usage: UsageTotals,
  /** Done tasks per bucket, oldest first, up to now. Empty until a task is done. */
  series: z.object({ bucketMs: z.number().int().positive(), done: z.array(z.object({ start: z.iso.datetime(), count: Count })) }),
  byRole: z.array(z.object({ role: RoleId, tasksDone: Count, tasksTotal: Count, avgCycleMs: Ms.optional(), usage: UsageTotals })),
  byAgent: z.array(z.object({ agent: AgentId, role: RoleId, usage: UsageTotals })),
  /** One entry per task, oldest first. */
  byTask: z.array(TaskUsage),
  reworkCount: Count,
});
export type WorkspaceMetrics = z.infer<typeof WorkspaceMetrics>;
