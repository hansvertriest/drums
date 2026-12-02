<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { timelineScale } from '../../orchestration/timeline';
import { useTasks } from '../../stores/tasks';
import TimelineLane from './TimelineLane.vue';

/** Keeps "now" moving while tasks run. */
const TICK_MS = 30_000;

const tasks = useTasks();
const now = ref(new Date());
let ticker: ReturnType<typeof setInterval> | undefined;
onMounted(() => {
  ticker = setInterval(() => (now.value = new Date()), TICK_MS);
});
onBeforeUnmount(() => clearInterval(ticker));

const timeline = computed(() => timelineScale(tasks.tasks, now.value));
</script>

<template>
  <div class="timeline">
    <p v-if="timeline.lanes.length === 0" class="empty">No tasks yet.</p>
    <div v-else class="lanes">
      <ul aria-label="Tasks over time">
        <TimelineLane v-for="lane in timeline.lanes" :key="lane.id" :lane="lane" />
      </ul>
      <span class="now" :style="{ left: `calc(110px + (100% - 116px) * ${timeline.now / 100})` }" aria-hidden="true" />
    </div>
  </div>
</template>

<style scoped>
.timeline {
  max-height: 40%;
  overflow: auto;
  padding: 4px 6px 8px;
  border-bottom: 1px solid var(--line);
}
.lanes {
  position: relative;
}
ul {
  margin: 0;
  padding: 0;
  list-style: none;
}
.now {
  position: absolute;
  top: 0;
  bottom: 0;
  border-left: 1px dashed var(--accent);
  pointer-events: none;
}
.empty {
  margin: 6px 8px;
  color: var(--muted);
  font-size: 13px;
}
</style>
