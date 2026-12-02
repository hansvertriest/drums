<script setup lang="ts">
import { ref } from 'vue';
import { useRailResize } from '../../composables/useRailResize';
import { RAIL_WIDTH, useUi } from '../../stores/ui';
import AgentTabs from '../chat/AgentTabs.vue';
import Composer from '../chat/Composer.vue';
import Thread from '../chat/Thread.vue';
import WorkspaceHeading from './WorkspaceHeading.vue';
import OrchestratorRail from '../orchestration/OrchestratorRail.vue';
import { useOrchestration } from '../../stores/orchestration';

const ui = useUi();
const orchestration = useOrchestration();
const rail = ref<HTMLElement>();
const resize = useRailResize(rail);
const { dragging } = resize;
</script>

<template>
  <section ref="rail" class="rail" aria-label="Chat">
    <WorkspaceHeading />
    <!-- The only place the rail depends on the mode. -->
    <OrchestratorRail v-if="orchestration.orchestrated" />
    <template v-else>
      <AgentTabs />
      <Thread />
      <Composer />
    </template>
    <div
      class="resize"
      :class="{ dragging }"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize chat"
      title="Drag to resize, double-click to reset"
      tabindex="0"
      :aria-valuenow="ui.railWidth"
      :aria-valuemin="RAIL_WIDTH.min"
      :aria-valuemax="RAIL_WIDTH.max"
      @pointerdown="resize.start"
      @pointermove="resize.move"
      @pointerup="resize.end"
      @pointercancel="resize.end"
      @dblclick="ui.setRailWidth(RAIL_WIDTH.default)"
      @keydown="resize.key"
    />
  </section>
</template>

<style scoped>
.rail {
  position: relative;
  display: flex;
  flex-direction: column;
  min-height: 0;
  background: var(--surface);
}
.resize {
  position: absolute;
  z-index: 5;
  top: 0;
  right: -4px;
  bottom: 0;
  width: 8px;
  cursor: col-resize;
  touch-action: none;
}
.resize:hover,
.resize.dragging,
.resize:focus-visible {
  background: linear-gradient(to right, transparent 3px, var(--accent) 3px, var(--accent) 5px, transparent 5px);
  outline: none;
}
@media (max-width: 900px) {
  .resize {
    display: none;
  }
}
</style>
