<script setup lang="ts">
import type { TaskNode } from '../../stores/tasks';
import { useTasks } from '../../stores/tasks';
import { useAgents } from '../../stores/agents';

defineProps<{ node: TaskNode; depth: number }>();
const tasks = useTasks();
const agents = useAgents();
</script>

<template>
  <li>
    <button
      type="button"
      class="node"
      :class="[node.task.status, { on: tasks.selectedId === node.task.id }]"
      :style="{ paddingLeft: `${8 + depth * 14}px` }"
      :aria-current="tasks.selectedId === node.task.id"
      @click="tasks.selectedId = node.task.id"
    >
      <span class="dot" :title="node.task.status" />
      <span class="title">{{ node.task.title }}</span>
      <span class="meta">{{ node.task.agent ? agents.nameOf(node.task.agent) : node.task.role }} · {{ node.task.status }}</span>
    </button>
    <ul v-if="node.children.length > 0">
      <TaskNode v-for="child in node.children" :key="child.task.id" :node="child" :depth="depth + 1" />
    </ul>
  </li>
</template>

<style scoped>
ul {
  margin: 0;
  padding: 0;
  list-style: none;
}
.node {
  display: grid;
  grid-template-columns: 10px minmax(0, 1fr) auto;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 4px 8px;
  border: 0;
  border-radius: 7px;
  background: none;
  text-align: left;
  font-size: 13px;
}
.node:hover,
.node.on {
  background: var(--surface-2);
}
.dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--muted);
}
.queued .dot {
  background: none;
  box-shadow: inset 0 0 0 1.5px var(--muted);
}
.running .dot {
  background: var(--accent);
}
.waiting .dot {
  background: var(--mod);
}
.done .dot {
  background: var(--add);
}
.failed .dot {
  background: var(--del);
}
.title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.cancelled .title {
  text-decoration: line-through;
  color: var(--muted);
}
.meta {
  color: var(--muted);
  font-size: 11.5px;
  white-space: nowrap;
}
</style>
