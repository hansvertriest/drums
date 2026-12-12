import type { AgentId, Task, TaskUsage } from '@drums/protocol';
import { usageLine } from './task-messages.js';

const EXCERPT = 300;
const clip = (text: string | undefined) => (text && text.length > EXCERPT ? `${text.slice(0, EXCERPT)}…` : text);

/** One line of the board, as the orchestrator reads it: the tree by `parent`, results cut short. */
export interface BoardEntry {
  id: string;
  title: string;
  role: string;
  status: Task['status'];
  parent?: string;
  agent?: string;
  retryOf?: string;
  result?: string;
  failure?: string;
  /** What it cost so far: cost, model calls, context per call, duration. */
  usage?: string;
  /** Running, and its agent waits on the user (a role that talks to them, such as the Review Buddy): not stuck. */
  withUser?: true;
}

/** The task board: every task, oldest first, with the names agents know each other by. */
export function taskBoard(
  tasks: readonly Task[],
  nameOf: (agent: AgentId) => string,
  usage: readonly TaskUsage[] = [],
  waitsOnUser: (task: Task) => boolean = () => false,
): BoardEntry[] {
  return tasks.map((task) => {
    const spent = usage.find((entry) => entry.task === task.id);
    const result = clip(task.result);
    const failure = clip(task.failure);
    return {
      id: task.id,
      title: task.title,
      role: task.role,
      status: task.status,
      ...(task.parent ? { parent: task.parent } : {}),
      ...(task.agent ? { agent: nameOf(task.agent) } : {}),
      ...(task.retryOf ? { retryOf: task.retryOf } : {}),
      ...(result ? { result } : {}),
      ...(failure ? { failure } : {}),
      ...(spent && task.startedAt ? { usage: usageLine(spent) } : {}),
      ...(waitsOnUser(task) ? { withUser: true as const } : {}),
    };
  });
}
