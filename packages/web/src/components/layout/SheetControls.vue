<script setup lang="ts">
import { useSheet } from '../../stores/sheet';

/** ⤢ and ✕, at the end of each bar in the side sheet. */
const sheet = useSheet();
</script>

<template>
  <span class="controls">
    <button
      type="button"
      class="sheet-control"
      :aria-label="sheet.expanded ? 'Shrink' : 'Expand'"
      :title="sheet.expanded ? 'Shrink' : 'Expand'"
      :aria-pressed="sheet.expanded"
      @click="sheet.expanded = !sheet.expanded"
    >
      {{ sheet.expanded ? '⤡' : '⤢' }}
    </button>
    <button type="button" class="sheet-control" aria-label="Close" title="Close (Esc goes back)" @click="sheet.close()">✕</button>
  </span>
</template>

<style scoped>
.controls {
  flex: none;
  display: flex;
  gap: 2px;
}
.sheet-control {
  width: 28px;
  height: 28px;
  border: 0;
  border-radius: 7px;
  background: none;
  color: var(--muted);
  font-size: 13px;
}
.sheet-control:hover {
  background: var(--surface-2);
  color: var(--ink);
}
</style>
