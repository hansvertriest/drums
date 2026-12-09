<script setup lang="ts">
import { computed, ref } from 'vue';
import { useDismiss } from '../../composables/useDismiss';
import { formatUsd } from '../../format';
import { useMetrics } from '../../stores/metrics';
import { useOrchestration } from '../../stores/orchestration';
import MetricsPopover from '../metrics/MetricsPopover.vue';

/** One "◔ 4/6 · $3.18" chip; the detail is in its popover (spec §2). */
const store = useMetrics();
const orchestration = useOrchestration();
const open = ref(false);
const root = ref<HTMLElement>();
useDismiss(root, '[data-metrics-trigger]', () => (open.value = false));

const text = computed(() => {
  const m = store.metrics;
  if (!m) return '';
  const cost = formatUsd(m.usage.costUsd);
  return orchestration.orchestrated ? `${m.tasks.done}/${m.tasks.total} · ${cost}` : cost;
});
</script>

<template>
  <span v-if="store.metrics" class="metrics">
    <button type="button" class="header-pill" data-metrics-trigger :aria-expanded="open" aria-label="Metrics" title="Metrics" @click="open = !open">
      <span aria-hidden="true">◔</span><b>{{ text }}</b>
    </button>
    <span v-if="open" ref="root"><MetricsPopover :metrics="store.metrics" :orchestrated="orchestration.orchestrated" /></span>
  </span>
</template>

<style scoped>
.metrics {
  position: relative;
}
</style>
