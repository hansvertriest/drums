<script setup lang="ts">
import type { Autonomy } from '@drums/protocol';
import { ref } from 'vue';
import { useOrchestration } from '../../stores/orchestration';
import AutonomyControl from '../orchestration/AutonomyControl.vue';
import BudgetMeter from '../orchestration/BudgetMeter.vue';
import ResponsivePanel from '../shared/ResponsivePanel.vue';

/** The autonomy level (orchestrated only); its popover has the levels, the budget meter and the strategy (spec §2). */
const orchestration = useOrchestration();
const open = ref(false);

const LABEL: Record<Autonomy, string> = { 1: 'Ask often', 2: 'Ask for plan', 3: 'Autonomous' };
</script>

<template>
  <template v-if="orchestration.orchestrated">
    <button type="button" class="header-pill" data-autonomy-trigger :aria-expanded="open" aria-label="Autonomy" title="Autonomy" @click="open = !open">
      <span aria-hidden="true">◐</span><span class="label">{{ LABEL[orchestration.autonomy] }}</span>
    </button>
    <ResponsivePanel v-if="open" label="Autonomy" dismiss-trigger="[data-autonomy-trigger]" :style="{ top: '56px', right: '14px', width: '330px' }" @close="open = false">
      <BudgetMeter />
      <AutonomyControl />
    </ResponsivePanel>
  </template>
</template>
