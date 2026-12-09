<script setup lang="ts">
import { computed } from 'vue';
import { useOpenNode } from '../../composables/useOpenNode';
import { useAgents } from '../../stores/agents';
import { useTasks } from '../../stores/tasks';

/**
 * "Orchestrator › Designer · t3" while a task is open; ✕ goes back to the orchestrator. On phones
 * the task is full-screen and this is its bar: ← goes back to the timeline.
 */
const tasks = useTasks();
const agents = useAgents();
const node = useOpenNode();
const where = computed(() => {
  const task = tasks.selected;
  if (!task) return undefined;
  return `${task.agent ? agents.nameOf(task.agent) : task.role} · ${task.id}`;
});
</script>

<template>
  <nav v-if="node.orchestrator.value && where" class="crumbs" aria-label="Where you are">
    <button type="button" class="up" aria-label="Back to the timeline" title="Back to the timeline" @click="node.home()">←</button>
    <button type="button" class="root" @click="node.home()">{{ node.orchestrator.value.name }}</button>
    <span aria-hidden="true">›</span>
    <b>{{ where }}</b>
    <span class="title">{{ tasks.selected?.title }}</span>
    <button type="button" class="back" aria-label="Back to the orchestrator" title="Back to the orchestrator" @click="node.home()">✕</button>
  </nav>
</template>

<style scoped>
.crumbs {
  flex: none;
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  padding: 6px 16px;
  border-bottom: 1px solid var(--line);
  color: var(--muted);
  font-size: 12.5px;
  white-space: nowrap;
}
.crumbs b {
  color: var(--ink);
}
.root {
  padding: 0;
  border: 0;
  background: none;
  color: var(--accent);
}
.title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}
.back {
  flex: none;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: none;
  color: var(--muted);
}
.up {
  display: none;
}
.back:hover {
  background: var(--surface-2);
  color: var(--ink);
}
@media (max-width: 900px) {
  .crumbs {
    gap: 8px;
    padding: 8px 12px;
    font-size: 14px;
  }
  .up {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 32px;
    padding: 0;
    border: 0;
    border-radius: 8px;
    background: none;
    font-size: 18px;
  }
  .root,
  .root + span,
  .back {
    display: none;
  }
}
</style>
