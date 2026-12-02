import type { AgentId, Task } from '@drums/protocol';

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
}

/** The task board: every task, oldest first, with the names agents know each other by. */
export function taskBoard(tasks: readonly Task[], nameOf: (agent: AgentId) => string): BoardEntry[] {
  return tasks.map((task) => {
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
    };
  });
}
