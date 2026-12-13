import { z } from 'zod';
import { AgentId, RoleId } from './ids.js';

/** `t1`, `t2`… per workspace. Ends up in file names. */
export const TaskId = z.string().regex(/^t\d+$/);
export type TaskId = z.infer<typeof TaskId>;

/**
 * - `queued`: waiting for a free slot.
 * - `running`: an agent works on it.
 * - `waiting`: its agent asked a question and waits for the answer.
 * - `done`, `failed`, `cancelled`: final.
 */
export const TaskStatus = z.enum(['queued', 'running', 'waiting', 'done', 'failed', 'cancelled']);
export type TaskStatus = z.infer<typeof TaskStatus>;

/** How big a task may grow, in model calls: config maps each to a ceiling. */
export const TaskSize = z.enum(['S', 'M', 'L']);
export type TaskSize = z.infer<typeof TaskSize>;

/** What kind of work a task is, for retrospectives: how many review rounds and fix tasks a job took. */
export const TaskKind = z.enum(['build', 'review', 'fix', 'research', 'design']);
export type TaskKind = z.infer<typeof TaskKind>;

export const FINAL_TASK_STATUSES: readonly TaskStatus[] = ['done', 'failed', 'cancelled'];

/**
 * One piece of delegated work: the unit throughput, cycle time and the task tree are measured in.
 *
 * @entity task
 * @holds One piece of delegated work: who delegated it to which role, its instruction, status, agent, result and times.
 * @invariant `id` is `t` followed by a number.
 * @invariant `title` is 1 to 80 characters after trimming.
 */
export const Task = z.object({
  id: TaskId,
  /** The task this one was delegated from. */
  parent: TaskId.optional(),
  /** The agent that delegated it. */
  by: AgentId,
  role: RoleId,
  title: z.string().trim().min(1).max(80),
  instruction: z.string().min(1),
  status: TaskStatus,
  /** The agent that works on it, once it runs. */
  agent: AgentId.optional(),
  createdAt: z.iso.datetime(),
  startedAt: z.iso.datetime().optional(),
  /** Set once, when it reaches a final status. */
  endedAt: z.iso.datetime().optional(),
  result: z.string().optional(),
  failure: z.string().optional(),
  /** The failed task this one tries again. */
  retryOf: TaskId.optional(),
  /** What a `waiting` task waits for: an answer to its question, or the usage limit to reset (`until`, if known). */
  waitingFor: z
    .discriminatedUnion('kind', [z.object({ kind: z.literal('question') }), z.object({ kind: z.literal('limit'), until: z.iso.datetime().optional() })])
    .optional(),
  size: TaskSize.optional(),
  kind: TaskKind.optional(),
  /** The strategy version the workspace ran when it was delegated. */
  strategy: z.object({ id: z.string().min(1), version: z.number().int().nonnegative() }).optional(),
  /** Done, but stopped at its size: the result says what is left. */
  partial: z.boolean().optional(),
  /** The approved plan it was delegated under: the id of that plan's row. */
  plan: z.string().optional(),
});
export type Task = z.infer<typeof Task>;
export type TaskDraft = Omit<Task, 'id'>;
