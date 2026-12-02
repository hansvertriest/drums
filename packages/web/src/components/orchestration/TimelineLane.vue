<script setup lang="ts">
import type { Lane } from '../../orchestration/timeline';
import { useTasks } from '../../stores/tasks';

defineProps<{ lane: Lane }>();
const tasks = useTasks();
const style = (span: { left: number; width: number }) => ({ left: `${span.left}%`, width: `max(${span.width}%, 2px)` });
</script>

<template>
  <li>
    <button type="button" class="lane" :class="[lane.status, { on: tasks.selectedId === lane.id }]" :aria-current="tasks.selectedId === lane.id" @click="tasks.selectedId = lane.id">
      <span class="title">{{ lane.title }}</span>
      <span class="track" :title="`${lane.id} · ${lane.status}`">
        <span v-if="lane.queued" class="queued" :style="style(lane.queued)" />
        <span v-if="lane.run" class="run" :style="style(lane.run)" />
      </span>
    </button>
  </li>
</template>

<style scoped>
.lane {
  display: grid;
  grid-template-columns: 96px minmax(0, 1fr);
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 3px 6px;
  border: 0;
  border-radius: 6px;
  background: none;
  text-align: left;
  font-size: 12px;
}
.lane:hover,
.lane.on {
  background: var(--surface-2);
}
.title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.track {
  position: relative;
  height: 10px;
}
.queued,
.run {
  position: absolute;
  top: 1px;
  height: 8px;
  border-radius: 4px;
}
.queued {
  background: repeating-linear-gradient(135deg, var(--line) 0 2px, transparent 2px 5px);
}
.run {
  background: var(--accent);
}
.done .run {
  background: var(--add);
}
.failed .run {
  background: var(--del);
}
.waiting .run {
  background: var(--mod);
}
.cancelled .run {
  background: var(--muted);
}
</style>
