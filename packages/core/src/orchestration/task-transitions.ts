import { FINAL_TASK_STATUSES, type TaskStatus } from '@drums/protocol';

/** Where a task may go from each status. Anything not listed is refused. */
const NEXT: Record<TaskStatus, readonly TaskStatus[]> = {
  queued: ['running', 'failed', 'cancelled'],
  running: ['waiting', 'done', 'failed', 'cancelled'],
  waiting: ['running', 'cancelled'],
  done: [],
  failed: [],
  cancelled: [],
};

export const canMove = (from: TaskStatus, to: TaskStatus): boolean => NEXT[from].includes(to);

export const isFinal = (status: TaskStatus): boolean => FINAL_TASK_STATUSES.includes(status);
