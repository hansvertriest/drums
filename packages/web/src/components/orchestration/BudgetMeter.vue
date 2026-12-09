<script setup lang="ts">
import { computed } from 'vue';
import { formatUsd } from '../../format';
import { useMetrics } from '../../stores/metrics';
import { useOrchestration } from '../../stores/orchestration';

/** How much of the budget is used, by whichever limit is closest. Nothing without a budget. */
const orchestration = useOrchestration();
const metrics = useMetrics();

const meter = computed(() => {
  const budget = orchestration.budget;
  const m = metrics.metrics;
  if (!budget || !m) return undefined;
  if (budget.costUsd) return { used: m.usage.costUsd / budget.costUsd, text: `${formatUsd(m.usage.costUsd)} of ${formatUsd(budget.costUsd)}` };
  if (budget.tasks) return { used: m.tasks.total / budget.tasks, text: `${m.tasks.total} of ${budget.tasks} tasks` };
  return undefined;
});
</script>

<template>
  <div v-if="meter" class="meter" :title="meter.text">
    <span>Budget · {{ meter.text }}</span>
    <i><b :style="{ width: `${Math.min(100, meter.used * 100)}%` }" :class="{ over: meter.used >= 1 }" /></i>
  </div>
</template>

<style scoped>
.meter {
  display: grid;
  gap: 4px;
  color: var(--muted);
  font-size: 12px;
}
.meter i {
  height: 6px;
  border-radius: 3px;
  background: var(--surface-2);
  overflow: hidden;
}
.meter b {
  display: block;
  height: 100%;
  background: var(--accent);
}
.meter b.over {
  background: var(--del);
}
</style>
