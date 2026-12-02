import type { Task } from '@drums/protocol';
import type { TaskStore } from '../../ports/store.js';
import { clone } from './clone.js';

export function createMemoryTaskStore(): TaskStore {
  const tasks = new Map<string, Task[]>();
  return {
    async createTask(workspace, draft) {
      const list = tasks.get(workspace) ?? [];
      const task = { ...draft, id: `t${list.length + 1}` };
      tasks.set(workspace, [...list, task]);
      return clone(task);
    },
    async updateTask(workspace, id, change) {
      const list = tasks.get(workspace) ?? [];
      const current = list.find((task) => task.id === id);
      if (!current) throw new Error(`No task ${id}`);
      const next = change(clone(current));
      tasks.set(workspace, list.map((task) => (task.id === id ? next : task)));
      return clone(next);
    },
    getTask: async (workspace, id) => clone(tasks.get(workspace)?.find((task) => task.id === id)),
    listTasks: async (workspace) => clone(tasks.get(workspace) ?? []),
  };
}
