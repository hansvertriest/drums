import type { Task, TaskId } from '@drums/protocol';

/** Where a bar sits, in percent of the lane. */
export interface Span {
  left: number;
  width: number;
}

export interface Lane {
  id: TaskId;
  title: string;
  status: Task['status'];
  /** From created to started: waiting for a slot. */
  queued?: Span;
  /** From started to ended, or now. */
  run?: Span;
}

export interface Timeline {
  start: number;
  end: number;
  lanes: Lane[];
  /** Where now is, in percent. */
  now: number;
}

const FINAL: readonly Task['status'][] = ['done', 'failed', 'cancelled'];

/**
 * Layout, not metrics: where each task's bars go on a shared time axis that runs from the first task
 * created to now (or the last end, if that is later). Times are the server's; this only places them.
 */
export function timelineScale(tasks: readonly Task[], now: Date): Timeline {
  const at = (iso: string) => Date.parse(iso);
  const nowMs = now.getTime();
  if (tasks.length === 0) return { start: nowMs, end: nowMs, lanes: [], now: 100 };
  const start = Math.min(...tasks.map((task) => at(task.createdAt)));
  const end = Math.max(nowMs, ...tasks.flatMap((task) => (task.endedAt ? [at(task.endedAt)] : [])));
  const total = Math.max(1, end - start);
  const span = (from: number, to: number): Span => ({ left: ((from - start) / total) * 100, width: (Math.max(0, to - from) / total) * 100 });

  const lanes = tasks.map((task): Lane => {
    const created = at(task.createdAt);
    const stopped = task.endedAt ? at(task.endedAt) : nowMs;
    const started = task.startedAt ? at(task.startedAt) : undefined;
    // A task that never started waited until it ended (cancelled) or until now.
    const queuedUntil = started ?? (FINAL.includes(task.status) ? stopped : nowMs);
    return {
      id: task.id,
      title: task.title,
      status: task.status,
      ...(queuedUntil > created ? { queued: span(created, queuedUntil) } : {}),
      ...(started !== undefined ? { run: span(started, stopped) } : {}),
    };
  });
  return { start, end, lanes, now: ((nowMs - start) / total) * 100 };
}
