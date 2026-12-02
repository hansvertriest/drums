import type { Task, TaskDraft, TaskId, WorkspaceId } from '@drums/protocol';

/** The tasks of a workspace. */
export interface TaskStore {
  /** Gives the task the next free id (`t1`, `t2`…). */
  createTask(workspace: WorkspaceId, task: TaskDraft): Promise<Task>;
  /** Read, change and write, one at a time per task. Throws if there is no such task. */
  updateTask(workspace: WorkspaceId, id: TaskId, change: (task: Task) => Task): Promise<Task>;
  getTask(workspace: WorkspaceId, id: TaskId): Promise<Task | undefined>;
  /** Oldest first. */
  listTasks(workspace: WorkspaceId): Promise<Task[]>;
}
