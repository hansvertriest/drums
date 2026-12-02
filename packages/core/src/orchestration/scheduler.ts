import type { RoleId, Task, TaskId } from '@drums/protocol';
import { isFinal } from './task-transitions.js';

export interface Limits {
  /** How many tasks may run at once in a workspace. */
  maxParallel: number;
  /** Roles of which only one task may run or wait at a time, e.g. those that change the shared branch. */
  exclusive(role: RoleId): boolean;
}

const byAge = (a: Task, b: Task) => a.createdAt.localeCompare(b.createdAt) || Number(a.id.slice(1)) - Number(b.id.slice(1));

/**
 * The queued tasks to start now, oldest first. A running task takes a slot unless it only waits for
 * subtasks it started: counting those would let a tree of tasks wait on itself forever.
 * An exclusive role's task waits while another of its kind runs; younger tasks of other roles go past it.
 */
export function nextToStart(tasks: readonly Task[], { maxParallel, exclusive }: Limits): TaskId[] {
  const waitsOnSubtasks = (task: Task) => tasks.some((other) => other.parent === task.id && !isFinal(other.status));
  let slots = maxParallel - tasks.filter((task) => task.status === 'running' && !waitsOnSubtasks(task)).length;
  let exclusiveTaken = tasks.some((task) => (task.status === 'running' || task.status === 'waiting') && exclusive(task.role));
  const start: TaskId[] = [];
  for (const task of tasks.filter((t) => t.status === 'queued').sort(byAge)) {
    if (slots <= 0) break;
    if (exclusive(task.role)) {
      if (exclusiveTaken) continue;
      exclusiveTaken = true;
    }
    start.push(task.id);
    slots -= 1;
  }
  return start;
}
