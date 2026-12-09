<script setup lang="ts">
import { useSheet } from '../../stores/sheet';

/** Phones: ← at the start of a full-screen artifact or list, one step back on the Esc stack (spec §2). */
const sheet = useSheet();
</script>

<template>
  <button type="button" class="sheet-back" aria-label="Back" title="Back" @click="sheet.back()">←</button>
</template>

<style scoped>
.sheet-back {
  display: none;
}
@media (max-width: 900px) {
  .sheet-back {
    flex: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 32px;
    margin-left: -8px;
    padding: 0;
    border: 0;
    border-radius: 8px;
    background: none;
    font-size: 18px;
  }
}
</style>
