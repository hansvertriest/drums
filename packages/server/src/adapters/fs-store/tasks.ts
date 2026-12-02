import { readdir } from 'node:fs/promises';
import { createTurns, type TaskStore } from '@drums/core';
import { Task } from '@drums/protocol';
import { readJson, toJson, writeAtomic, writeNew } from './files.js';
import type { createPaths } from './paths.js';

const FILE = /^t(\d+)\.json$/;

const numbers = async (dir: string): Promise<number[]> => {
  const names = await readdir(dir).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return [] as string[];
    throw error;
  });
  return names.flatMap((name) => {
    const match = FILE.exec(name);
    return match ? [Number(match[1])] : [];
  });
};

/** `.drums/tasks/t3.json`, one file per task, rewritten atomically as it changes. */
export function createTaskStore(paths: ReturnType<typeof createPaths>): TaskStore {
  /** One change at a time per task, so racing read-change-writes don't lose each other's changes. */
  const inTurn = createTurns();
  const read = async (workspace: string, id: string) => readJson(paths.task(workspace, id), Task);

  return {
    /** Writing the file without overwriting is the claim on an id: a racing writer takes the next one. */
    async createTask(workspace, draft) {
      for (let n = Math.max(0, ...(await numbers(paths.tasks(workspace)))) + 1; ; n++) {
        const task = Task.parse({ ...draft, id: `t${n}` });
        if (await writeNew(paths.task(workspace, task.id), toJson(task))) return task;
      }
    },
    updateTask: (workspace, id, change) =>
      inTurn(`${workspace}/${id}`, async () => {
        const current = await read(workspace, id);
        if (!current) throw new Error(`No task ${id}`);
        const next = Task.parse(change(current));
        await writeAtomic(paths.task(workspace, id), toJson(next));
        return next;
      }),
    getTask: read,
    async listTasks(workspace) {
      const sorted = (await numbers(paths.tasks(workspace))).sort((a, b) => a - b);
      const tasks = await Promise.all(sorted.map((n) => read(workspace, `t${n}`)));
      return tasks.filter((task) => task !== undefined);
    },
  };
}
