<script setup lang="ts">
import { useUi } from '../../stores/ui';
import MetricStrip from '../metrics/MetricStrip.vue';
import SendButton from './SendButton.vue';
import WorkspaceNameButton from './WorkspaceNameButton.vue';

/** The workspace's name and status, the figures, the Steps toggle and Send. The full header comes with M29. */
const ui = useUi();
</script>

<template>
  <header class="heading">
    <WorkspaceNameButton />
    <MetricStrip class="metrics" />
    <button type="button" class="icon-button" aria-label="Steps" title="Steps" :aria-pressed="ui.showSteps" @click="ui.showSteps = !ui.showSteps">
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M3 4h2M3 8h2M3 12h2M7.5 4H13M7.5 8H13M7.5 12H13" /></svg>
    </button>
    <SendButton />
  </header>
</template>

<style scoped>
.heading {
  flex: none;
  display: flex;
  align-items: center;
  gap: 8px;
  height: 52px;
  padding: 0 14px;
  border-bottom: 1px solid var(--line);
  background: var(--surface);
}
/* The phone's top bar says this. */
@media (max-width: 900px) {
  .heading {
    display: none;
  }
}
</style>
