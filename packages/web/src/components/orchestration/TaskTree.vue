<script setup lang="ts">
import { useTasks } from '../../stores/tasks';
import TaskNode from './TaskNode.vue';

/** `waitingOnYou`: what the "You" node says, if anything waits on the user. */
defineProps<{ waitingOnYou?: string | undefined }>();
const tasks = useTasks();
</script>

<template>
  <div class="tree">
    <button v-if="waitingOnYou" type="button" class="you" @click="tasks.selectedId = undefined"><span class="dot" />You · {{ waitingOnYou }}</button>
    <p v-if="tasks.tree.length === 0" class="empty">No tasks yet.</p>
    <ul v-else aria-label="Tasks">
      <TaskNode v-for="node in tasks.tree" :key="node.task.id" :node="node" :depth="0" />
    </ul>
  </div>
</template>

<style scoped>
.tree {
  max-height: 40%;
  overflow: auto;
  padding: 4px 6px 8px;
  border-bottom: 1px solid var(--line);
}
ul {
  margin: 0;
  padding: 0;
  list-style: none;
}
.you {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 5px 8px;
  border: 0;
  border-radius: 7px;
  background: var(--accent-soft);
  color: var(--accent);
  font-size: 13px;
  font-weight: 500;
  text-align: left;
}
.you .dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--accent);
}
.empty {
  margin: 6px 8px;
  color: var(--muted);
  font-size: 13px;
}
</style>
