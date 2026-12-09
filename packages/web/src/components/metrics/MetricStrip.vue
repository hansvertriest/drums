<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { formatDuration, formatRate, formatTokens } from '../../format';
import { useMetrics } from '../../stores/metrics';
import { useOrchestration } from '../../stores/orchestration';
import MetricsPopover from './MetricsPopover.vue';

const store = useMetrics();
const orchestration = useOrchestration();
const open = ref(false);
const root = ref<HTMLElement>();

/** Each figure as the server gave it, only formatted. Peer workspaces have no tasks, so only tokens and time on you. */
const items = computed(() => {
  const m = store.metrics;
  if (!m) return [];
  const tokens = { label: 'tok', value: formatTokens(m.usage.inputTokens + m.usage.outputTokens) };
  const onYou = { label: 'on you', value: formatDuration(m.waitingOnYouMs) };
  if (!orchestration.orchestrated) return [tokens, onYou];
  return [
    { label: 'done', value: `${m.tasks.done}/${m.tasks.total}` },
    { label: '', value: m.throughputPerHour === undefined ? '–/h' : formatRate(m.throughputPerHour) },
    { label: 'cycle', value: m.avgCycleMs === undefined ? '–' : formatDuration(m.avgCycleMs) },
    onYou,
    tokens,
  ];
});

const onDocument = (event: Event) => {
  if (open.value && root.value && !root.value.contains(event.target as Node)) open.value = false;
};
const onKey = (event: KeyboardEvent) => {
  // Closing is this Esc's step; the side sheet's Esc stack leaves it alone.
  if (event.key !== 'Escape' || !open.value) return;
  open.value = false;
  event.preventDefault();
};
onMounted(() => {
  document.addEventListener('pointerdown', onDocument);
  document.addEventListener('keydown', onKey);
});
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onDocument);
  document.removeEventListener('keydown', onKey);
});
</script>

<template>
  <div v-if="store.metrics" ref="root" class="strip">
    <button type="button" class="figures" :aria-expanded="open" aria-label="Metrics" @click="open = !open">
      <span v-for="item in items" :key="item.label || item.value" class="figure">
        <b>{{ item.value }}</b>{{ item.label ? ` ${item.label}` : '' }}
      </span>
    </button>
    <MetricsPopover v-if="open" :metrics="store.metrics" :orchestrated="orchestration.orchestrated" />
  </div>
</template>

<style scoped>
.strip {
  position: relative;
}
.figures {
  display: flex;
  gap: 12px;
  padding: 4px 8px;
  border: 0;
  border-radius: 8px;
  background: none;
  color: var(--muted);
  font-size: 12px;
  white-space: nowrap;
}
.figures:hover,
.figures[aria-expanded='true'] {
  background: var(--surface-2);
}
b {
  color: var(--ink);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
</style>
