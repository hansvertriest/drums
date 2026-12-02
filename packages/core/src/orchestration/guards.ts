import type { Budget, Task, TaskId } from '@drums/protocol';

/** What a budget is measured against. */
export interface Spent {
  costUsd: number;
  /** Since the first task started. */
  minutes: number;
  tasks: number;
}

/** Each time the user lets it go on, it may spend another quarter of the budget. */
export const LIFT = 0.25;

/** Why the budget is reached, or undefined if it isn't. `lifts` is how often the user let it go past. */
export function checkBudget(spent: Spent, budget: Budget | undefined, lifts = 0): string | undefined {
  if (!budget) return undefined;
  const scale = 1 + LIFT * lifts;
  const { costUsd, minutes, tasks } = budget;
  if (costUsd !== undefined && spent.costUsd >= costUsd * scale) return `it has spent $${spent.costUsd.toFixed(2)} of $${(costUsd * scale).toFixed(2)}`;
  if (minutes !== undefined && spent.minutes >= minutes * scale) return `it has run ${Math.round(spent.minutes)} of ${Math.round(minutes * scale)} minutes`;
  if (tasks !== undefined && spent.tasks >= tasks * scale) return `it has delegated ${spent.tasks} of ${Math.floor(tasks * scale)} tasks`;
  return undefined;
}

/** How many tasks before this one failed in its chain of retries: 0 for a first attempt. */
export function retryDepth(tasks: readonly Task[], id: TaskId): number {
  let depth = 0;
  let task = tasks.find((t) => t.id === id);
  while (task?.retryOf) {
    depth += 1;
    const previous: TaskId = task.retryOf;
    task = tasks.find((t) => t.id === previous);
  }
  return depth;
}

/** Minutes since the first task started, or 0 before any did. */
export function minutesSince(tasks: readonly Task[], now: Date): number {
  const starts = tasks.flatMap((task) => (task.startedAt ? [Date.parse(task.startedAt)] : []));
  return starts.length > 0 ? (now.getTime() - Math.min(...starts)) / 60_000 : 0;
}
