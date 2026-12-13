/** @mechanic tracking */
import type { Task, TaskUsage, TurnRecord } from '@drums/protocol';

/**
 * What each task cost, from the turns recorded against it. Calls are model calls (`numTurns`), the context
 * is the tokens each call read on average, and the duration runs from its start to its end (or now).
 * A task without turns counts zero; its duration still runs once it started.
 */
export function usageByTask(turns: readonly TurnRecord[], tasks: readonly Task[], now: Date): TaskUsage[] {
  return tasks.map((task) => {
    const own = turns.filter((turn) => turn.task === task.id);
    const sum = (pick: (turn: TurnRecord) => number) => own.reduce((total, turn) => total + pick(turn), 0);
    const calls = sum((turn) => turn.usage?.numTurns ?? 0);
    const read = sum((turn) => (turn.usage ? turn.usage.inputTokens + turn.usage.cacheReadTokens + turn.usage.cacheCreationTokens : 0));
    const started = task.startedAt ? Date.parse(task.startedAt) : undefined;
    return {
      task: task.id,
      costUsd: sum((turn) => turn.usage?.costUsd ?? 0),
      calls,
      avgContext: calls > 0 ? Math.round(read / calls) : 0,
      durationMs: started === undefined ? 0 : Math.max(0, (task.endedAt ? Date.parse(task.endedAt) : now.getTime()) - started),
    };
  });
}
