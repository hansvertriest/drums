<script setup lang="ts">
import { ref } from 'vue';
import type { NodeArtifacts } from '../../orchestration/timeline';
import ArtifactCard from './ArtifactCard.vue';
import MovedLine from './MovedLine.vue';

/** `foldMoved`: the task is done, so its moved lines fold into one row. */
defineProps<{ node: NodeArtifacts; foldMoved?: boolean }>();
const showMoved = ref(false);
</script>

<template>
  <div v-if="node.cards.length > 0 || node.moved.length > 0" class="artifacts">
    <div v-if="node.cards.length > 0" class="cards">
      <ArtifactCard v-for="card in node.cards" :key="card.artifact.id" :card="card" />
    </div>
    <template v-if="node.moved.length > 0">
      <button v-if="foldMoved && !showMoved" type="button" class="fold" @click="showMoved = true">↗ {{ node.moved.length }} moved</button>
      <MovedLine v-for="line in foldMoved && !showMoved ? [] : node.moved" :key="line.artifact.id" :line="line" />
    </template>
  </div>
</template>

<style scoped>
.artifacts {
  display: grid;
  gap: 6px;
}
.cards {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(170px, 1fr));
  gap: 6px;
}
.fold {
  justify-self: start;
  padding: 2px 8px;
  border: 1px dashed var(--line);
  border-radius: 6px;
  background: none;
  color: var(--muted);
  font-size: 11.5px;
}
</style>
