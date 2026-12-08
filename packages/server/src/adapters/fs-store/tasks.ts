import type { TaskStore } from '@drums/core';
import { Task } from '@drums/protocol';
import { createNumberedRecords } from './numbered.js';
import type { createPaths } from './paths.js';

/** `.drums/tasks/t3.json`, one file per task, rewritten atomically as it changes. */
export function createTaskStore(paths: ReturnType<typeof createPaths>): TaskStore {
  const records = createNumberedRecords('t', 'task', Task);
  return {
    createTask: (workspace, draft) => records.create(paths.tasks(workspace), draft),
    updateTask: async (workspace, id, change) => records.update(paths.task(workspace, id), id, change),
    getTask: async (workspace, id) => records.read(paths.task(workspace, id)),
    listTasks: (workspace) => records.list(paths.tasks(workspace)),
  };
}
