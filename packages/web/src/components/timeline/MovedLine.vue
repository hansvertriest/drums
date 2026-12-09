<script setup lang="ts">
import type { MovedLine } from '../../orchestration/timeline';
import { useAgents } from '../../stores/agents';
import { useArtifacts } from '../../stores/artifacts';
import { useTasks } from '../../stores/tasks';

defineProps<{ line: MovedLine }>();
const agents = useAgents();
const artifacts = useArtifacts();
const tasks = useTasks();

/** "Designer · t3", or the name alone for an agent without a task. */
const where = (agent: string) => {
  const task = tasks.byAgent(agent);
  return task ? `${agents.nameOf(agent)} · ${task.id}` : agents.nameOf(agent);
};
</script>

<template>
  <button type="button" class="moved" @click="artifacts.open(line.artifact.id)">↗ {{ line.artifact.title }} moved to {{ where(line.to) }}</button>
</template>

<style scoped>
.moved {
  display: block;
  width: 100%;
  overflow: hidden;
  padding: 3px 8px;
  border: 1px dashed var(--line);
  border-radius: 6px;
  background: none;
  color: var(--muted);
  font-size: 11.5px;
  text-align: left;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.moved:hover {
  color: var(--ink);
}
</style>
