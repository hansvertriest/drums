<script setup lang="ts">
import { useSheet } from '../../stores/sheet';
import AllArtifacts from '../artifacts/AllArtifacts.vue';
import ArtifactView from '../artifacts/ArtifactView.vue';
import MapSheet from '../map/MapSheet.vue';

/**
 * The right-hand sheet (spec §2): an artifact, the branch map or all artifacts, whichever is on
 * top of the Esc stack. The map, once started, stays mounted underneath so it keeps its state.
 */
const sheet = useSheet();
</script>

<template>
  <aside v-show="sheet.isOpen" class="sheet" :class="{ expanded: sheet.expanded }">
    <ArtifactView v-if="sheet.top?.kind === 'artifact'" />
    <AllArtifacts v-else-if="sheet.top?.kind === 'all'" />
    <MapSheet v-if="sheet.mapStarted" v-show="sheet.top?.kind === 'map'" />
  </aside>
</template>

<style scoped>
.sheet {
  min-width: 0;
  min-height: 0;
  border-left: 1px solid var(--line);
  background: var(--bg);
  box-shadow: -8px 0 24px -16px var(--shadow);
}
</style>
