<script setup lang="ts">
import { computed } from 'vue';
import { useTasks } from '../../stores/tasks';

const props = defineProps<{ waitingOnYou?: string | undefined }>();
const tasks = useTasks();

/** Counts of what the server says each task is: a summary for the eye, not a metric. */
const parts = computed(() => {
  const count = (status: string) => tasks.tasks.filter((task) => task.status === status).length;
  const shown = [
    [count('running'), 'running'],
    [count('queued'), 'queued'],
    [count('waiting'), 'waiting'],
    [count('done'), 'done'],
    [count('failed'), 'failed'],
  ] as const;
  return [...shown.filter(([n]) => n > 0).map(([n, label]) => `${n} ${label}`), ...(props.waitingOnYou ? ['needs you'] : [])];
});
</script>

<template>
  <p class="summary">{{ parts.length > 0 ? parts.join(' · ') : 'No tasks yet' }}</p>
</template>

<style scoped>
.summary {
  margin: 0;
  padding: 4px 14px 8px;
  border-bottom: 1px solid var(--line);
  color: var(--muted);
  font-size: 12.5px;
}
</style>
