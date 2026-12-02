import type { AgentId, Task, TaskId } from '@drums/protocol';
import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import type { LiveModuleFactory } from '../live/registry';

export interface TaskNode {
  task: Task;
  children: TaskNode[];
}

/** The tasks of the open workspace as the server reports them, and which one the rail shows. No status logic here. */
export const useTasks = defineStore('tasks', () => {
  const tasks = ref<Task[]>([]);
  /** The task whose agent's thread is on screen; none means the orchestrator's own. */
  const selectedId = ref<TaskId>();

  const selected = computed(() => tasks.value.find((task) => task.id === selectedId.value));

  /** Nested by `parent`, oldest first at every level. A task whose parent is unknown sits at the top. */
  const tree = computed<TaskNode[]>(() => {
    const nodes = new Map(tasks.value.map((task) => [task.id, { task, children: [] as TaskNode[] }]));
    const roots: TaskNode[] = [];
    for (const node of nodes.values()) {
      const parent = node.task.parent ? nodes.get(node.task.parent) : undefined;
      (parent ? parent.children : roots).push(node);
    }
    return roots;
  });

  const load = (next: Task[]) => {
    tasks.value = next;
    if (!next.some((task) => task.id === selectedId.value)) selectedId.value = undefined;
  };
  /** Events carry the whole task, so the latest one wins. */
  const upsert = (task: Task) => {
    const at = tasks.value.findIndex((entry) => entry.id === task.id);
    if (at === -1) tasks.value.push(task);
    else tasks.value[at] = task;
  };
  const byAgent = (agent: AgentId) => tasks.value.find((task) => task.agent === agent);

  return { tasks, selectedId, selected, tree, load, upsert, byAgent };
});

export const tasksLive: LiveModuleFactory = () => {
  const tasks = useTasks();
  return {
    handlers: { 'task.changed': (event) => tasks.upsert(event.task) },
    load: (state) => tasks.load(state.tasks),
    reset: () => {
      tasks.selectedId = undefined;
    },
  };
};
