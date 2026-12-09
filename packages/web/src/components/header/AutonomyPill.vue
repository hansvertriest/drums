<script setup lang="ts">
import type { Autonomy } from '@drums/protocol';
import { computed, ref } from 'vue';
import { formatUsd } from '../../format';
import { useMetrics } from '../../stores/metrics';
import { useOrchestration } from '../../stores/orchestration';
import AutonomyControl from '../orchestration/AutonomyControl.vue';
import ResponsivePanel from '../shared/ResponsivePanel.vue';

/** The autonomy level (orchestrated only); its popover has the levels, the budget meter and the strategy (spec §2). */
const orchestration = useOrchestration();
const metrics = useMetrics();
const open = ref(false);

const LABEL: Record<Autonomy, string> = { 1: 'Ask often', 2: 'Ask for plan', 3: 'Autonomous' };

/** How much of the budget is used, by whichever limit is closest. */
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
  <template v-if="orchestration.orchestrated">
    <button type="button" class="header-pill" data-autonomy-trigger :aria-expanded="open" aria-label="Autonomy" title="Autonomy" @click="open = !open">
      <span aria-hidden="true">◐</span><span class="label">{{ LABEL[orchestration.autonomy] }}</span>
    </button>
    <ResponsivePanel v-if="open" label="Autonomy" dismiss-trigger="[data-autonomy-trigger]" :style="{ top: '56px', right: '14px', width: '330px' }" @close="open = false">
      <div v-if="meter" class="meter" :title="meter.text">
        <span>Budget · {{ meter.text }}</span>
        <i><b :style="{ width: `${Math.min(100, meter.used * 100)}%` }" :class="{ over: meter.used >= 1 }" /></i>
      </div>
      <AutonomyControl />
    </ResponsivePanel>
  </template>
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
