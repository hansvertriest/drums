import type { AgentId, RoleId, Task, TaskId, TaskKind, TaskSize, TaskStatus, WorkspaceId } from '@drums/protocol';
import { ConflictError, NotFoundError } from '../errors.js';
import type { EventBus } from '../events/event-bus.js';
import type { Clock } from '../ports/clock.js';
import type { TaskStore } from '../ports/store.js';
import { canMove, isFinal } from './task-transitions.js';

export interface NewTask {
  by: AgentId;
  role: RoleId;
  title: string;
  instruction: string;
  parent?: TaskId | undefined;
  retryOf?: TaskId | undefined;
  plan?: string | undefined;
  size?: TaskSize | undefined;
  strategy?: { id: string; version: number } | undefined;
  kind?: TaskKind | undefined;
}

export type TaskService = ReturnType<typeof createTaskService>;

/**
 * Tasks as pure state: creating them, the legal moves between statuses, and the events that go with them.
 * It never starts, stops or messages an agent; the orchestrator does that.
 */
export function createTaskService({ store, events, clock }: { store: TaskStore; events: EventBus; clock: Clock }) {
  const now = () => clock.now().toISOString();

  const announce = (workspace: WorkspaceId, task: Task) => {
    events.emit({ type: 'task.changed', workspace, task });
    return task;
  };

  /** Moves the task, refusing a move the table doesn't allow. Checked inside the store's update, so racing moves can't both win. */
  const move = async (workspace: WorkspaceId, id: TaskId, to: TaskStatus, change: (task: Task) => Partial<Task> = () => ({})) => {
    if (!(await store.getTask(workspace, id))) throw new NotFoundError(`No task ${id}.`);
    const task = await store.updateTask(workspace, id, (current) => {
      if (!canMove(current.status, to)) throw new ConflictError(`Task ${id} is ${current.status}, so it can't become ${to}.`);
      const next: Task = { ...current, ...change(current), status: to };
      // What it waited for is over once it moves on.
      if (to !== 'waiting') delete next.waitingFor;
      if (isFinal(to)) next.endedAt = now();
      return next;
    });
    return announce(workspace, task);
  };

  return {
    async create(workspace: WorkspaceId, draft: NewTask): Promise<Task> {
      const task = await store.createTask(workspace, {
        by: draft.by,
        role: draft.role,
        title: draft.title,
        instruction: draft.instruction,
        status: 'queued',
        createdAt: now(),
        ...(draft.parent ? { parent: draft.parent } : {}),
        ...(draft.retryOf ? { retryOf: draft.retryOf } : {}),
        ...(draft.plan ? { plan: draft.plan } : {}),
        ...(draft.size ? { size: draft.size } : {}),
        ...(draft.strategy ? { strategy: draft.strategy } : {}),
        ...(draft.kind ? { kind: draft.kind } : {}),
      });
      return announce(workspace, task);
    },
    /** An agent starts on it. */
    assign: (workspace: WorkspaceId, id: TaskId, agent: AgentId) => move(workspace, id, 'running', () => ({ agent, startedAt: now() })),
    /** Its agent waits: for the answer to its question, or for the usage limit to reset. */
    wait: (workspace: WorkspaceId, id: TaskId, waitingFor: NonNullable<Task['waitingFor']> = { kind: 'question' }) =>
      move(workspace, id, 'waiting', () => ({ waitingFor })),
    resume: (workspace: WorkspaceId, id: TaskId) => move(workspace, id, 'running'),
    /** `partial`: it stopped at its size, and the result says what is left. */
    finish: (workspace: WorkspaceId, id: TaskId, result: string, partial = false) => move(workspace, id, 'done', () => ({ result, ...(partial ? { partial } : {}) })),
    fail: (workspace: WorkspaceId, id: TaskId, failure: string) => move(workspace, id, 'failed', () => ({ failure })),
    cancel: (workspace: WorkspaceId, id: TaskId) => move(workspace, id, 'cancelled'),
    async get(workspace: WorkspaceId, id: TaskId): Promise<Task> {
      const task = await store.getTask(workspace, id);
      if (!task) throw new NotFoundError(`No task ${id}.`);
      return task;
    },
    list: (workspace: WorkspaceId) => store.listTasks(workspace),
  };
}
