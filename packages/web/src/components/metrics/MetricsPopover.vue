<script setup lang="ts">
import type { WorkspaceMetrics } from '@drums/protocol';
import { formatDuration, formatTokens, formatUsd } from '../../format';
import ThroughputBars from './ThroughputBars.vue';

defineProps<{ metrics: WorkspaceMetrics; orchestrated: boolean }>();
</script>

<template>
  <div class="popover" role="dialog" aria-label="Metrics">
    <ThroughputBars v-if="orchestrated" :series="metrics.series" />
    <table>
      <thead>
        <tr>
          <th>Role</th>
          <th v-if="orchestrated">Tasks</th>
          <th v-if="orchestrated">Cycle</th>
          <th>Tokens</th>
          <th>Cost</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in metrics.byRole" :key="row.role">
          <td>{{ row.role }}</td>
          <td v-if="orchestrated">{{ row.tasksDone }}/{{ row.tasksTotal }}</td>
          <td v-if="orchestrated">{{ row.avgCycleMs === undefined ? '–' : formatDuration(row.avgCycleMs) }}</td>
          <td>{{ formatTokens(row.usage.inputTokens + row.usage.outputTokens) }}</td>
          <td>{{ formatUsd(row.usage.costUsd) }}</td>
        </tr>
      </tbody>
    </table>
    <p class="total">
      Total {{ formatUsd(metrics.usage.costUsd) }} · {{ metrics.usage.turns }} turns · {{ formatTokens(metrics.usage.cacheReadTokens) }} read from cache
    </p>
  </div>
</template>

<style scoped>
.popover {
  position: absolute;
  z-index: 20;
  top: calc(100% + 6px);
  right: 0;
  width: 340px;
  display: grid;
  gap: 10px;
  padding: 12px;
  border-radius: 12px;
  background: var(--surface);
  box-shadow: 0 8px 32px var(--shadow);
  font-size: 12.5px;
}
table {
  width: 100%;
  border-collapse: collapse;
}
th,
td {
  padding: 3px 4px;
  text-align: right;
  font-variant-numeric: tabular-nums;
}
th:first-child,
td:first-child {
  text-align: left;
}
th {
  color: var(--muted);
  font-weight: 500;
}
.total {
  margin: 0;
  color: var(--muted);
}
</style>
