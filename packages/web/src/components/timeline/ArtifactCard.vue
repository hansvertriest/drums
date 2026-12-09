<script setup lang="ts">
import { computed } from 'vue';
import type { ArtifactCard } from '../../orchestration/timeline';
import { useAgents } from '../../stores/agents';
import { useAnswers } from '../../stores/answers';
import { useArtifacts } from '../../stores/artifacts';
import { useSheet } from '../../stores/sheet';

const props = defineProps<{ card: ArtifactCard }>();
const agents = useAgents();
const answers = useAnswers();
const artifacts = useArtifacts();
const sheet = useSheet();

const pending = computed(() => answers.pendingFor(props.card.artifact.id).length);
const isMap = computed(() => props.card.artifact.renderer === 'branch-map');
const on = computed(() => (isMap.value ? sheet.top?.kind === 'map' : artifacts.currentId === props.card.artifact.id));
const byline = computed(() => {
  const { latest, createdBy } = props.card;
  const by = agents.nameOf(latest.by);
  if (isMap.value) return `${by}`;
  return createdBy === latest.by ? `v${latest.version} by ${by}` : `v${latest.version} by ${by} · created by ${agents.nameOf(createdBy)}`;
});
</script>

<template>
  <button
    type="button"
    class="card"
    :class="{ on: on, map: isMap }"
    :aria-current="on"
    @click="sheet.openArtifact(card.artifact.id)"
  >
    <b>{{ isMap ? '⎇ ' : '' }}{{ card.artifact.title }}</b>
    <small>{{ byline }}<span v-if="pending" class="pending" :title="`${pending} answers not sent yet`">{{ pending }}</span></small>
  </button>
</template>

<style scoped>
.card {
  display: block;
  min-width: 0;
  padding: 6px 8px;
  border: 1px solid var(--line);
  border-radius: 6px;
  background: var(--surface);
  text-align: left;
}
.card:hover,
.card.on {
  border-color: var(--accent);
}
.card.map {
  border-style: dashed;
}
b {
  display: block;
  overflow: hidden;
  font-size: 12px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}
small {
  display: flex;
  align-items: center;
  gap: 6px;
  overflow: hidden;
  color: var(--muted);
  font-size: 11px;
  white-space: nowrap;
}
.pending {
  flex: none;
  min-width: 16px;
  padding: 0 4px;
  border-radius: 8px;
  background: var(--mod-bg);
  color: var(--mod);
  font-weight: 600;
  text-align: center;
}
</style>
