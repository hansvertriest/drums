<script setup lang="ts">
import { useSheet } from '../../stores/sheet';
import AllArtifacts from '../artifacts/AllArtifacts.vue';
import ArtifactView from '../artifacts/ArtifactView.vue';
import MapSheet from '../map/MapSheet.vue';
import ToldSheet from '../told/ToldSheet.vue';

/**
 * The right-hand sheet (spec §2): an artifact, the branch map, all artifacts or what an agent was told, whichever is on
 * top of the Esc stack. The map, once started, stays mounted underneath so it keeps its state.
 * On phones an artifact, the list or what an agent was told is full-screen, and the map is a bottom sheet over the
 * timeline at 60% that ⤢ makes full-screen.
 */
const sheet = useSheet();
</script>

<template>
  <div v-if="sheet.top?.kind === 'map' && !sheet.expanded" class="map-scrim" @click="sheet.back()" />
  <aside v-show="sheet.isOpen" class="sheet" :class="{ expanded: sheet.expanded, bottom: sheet.top?.kind === 'map' }">
    <ArtifactView v-if="sheet.top?.kind === 'artifact'" />
    <AllArtifacts v-else-if="sheet.top?.kind === 'all'" />
    <ToldSheet v-else-if="sheet.top?.kind === 'told'" :agent="sheet.top.agent" />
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
.map-scrim {
  display: none;
}
@media (max-width: 900px) {
  .sheet {
    border-left: 0;
    box-shadow: none;
  }
  .map-scrim {
    display: block;
    position: absolute;
    z-index: 29;
    inset: 0;
    background: var(--shadow);
  }
  .sheet.bottom {
    position: absolute;
    z-index: 30;
    inset: auto 0 0 0;
    height: 60%;
    overflow: hidden;
    border-radius: 18px 18px 0 0;
    box-shadow: 0 -8px 32px var(--shadow);
  }
  .sheet.bottom.expanded {
    height: 100%;
    border-radius: 0;
  }
}
</style>
