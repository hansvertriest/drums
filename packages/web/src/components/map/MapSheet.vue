<script setup lang="ts">
import { computed } from 'vue';
import { useMap } from '../../stores/map';
import BranchMap from '../artifacts/renderers/BranchMap.vue';
import SheetControls from '../layout/SheetControls.vue';

/** The branch map in the side sheet. It stays mounted once started, so the frame keeps its state. */
const map = useMap();
const additions = computed(() => map.repos.reduce((total, repo) => total + repo.additions, 0));
const deletions = computed(() => map.repos.reduce((total, repo) => total + repo.deletions, 0));
</script>

<template>
  <section class="map-sheet" aria-label="Branch map">
    <header class="bar">
      <b class="title">⎇ {{ map.branch ?? 'Branch map' }}</b>
      <small><span class="a">+{{ additions }}</span> <span class="d">−{{ deletions }}</span></small>
      <SheetControls class="end" />
    </header>
    <div class="frame"><BranchMap /></div>
  </section>
</template>

<style scoped>
.map-sheet {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  background: var(--bg);
}
.bar {
  flex: none;
  display: flex;
  align-items: center;
  gap: 8px;
  height: 48px;
  padding: 0 8px 0 14px;
  background: var(--surface);
  white-space: nowrap;
}
.title {
  min-width: 0;
  overflow: hidden;
  font-size: 13.5px;
  text-overflow: ellipsis;
}
small {
  font: 11.5px var(--mono);
}
.a {
  color: var(--add);
}
.d {
  color: var(--del);
}
.end {
  margin-left: auto;
}
.frame {
  flex: 1;
  min-height: 0;
}
</style>
