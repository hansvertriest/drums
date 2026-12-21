<script setup lang="ts">
import { computed } from 'vue';
import type { ArtifactCard } from '../../orchestration/timeline';
import { useAgents } from '../../stores/agents';
import { useAnswers } from '../../stores/answers';
import { useArtifacts } from '../../stores/artifacts';
import { useReviewShelf } from '../../stores/review-shelf';
import { useSheet } from '../../stores/sheet';
import { useWorkspaces } from '../../stores/workspaces';

const props = defineProps<{ card: ArtifactCard }>();
const agents = useAgents();
const answers = useAnswers();
const artifacts = useArtifacts();
const sheet = useSheet();
const shelf = useReviewShelf();
const workspaces = useWorkspaces();
/** Rule r3: blue while its latest version waits on the review shelf, as the shelf and Mission Control say. */
const waiting = computed(() => workspaces.currentId !== undefined && shelf.entryFor(workspaces.currentId, props.card.artifact.id) !== undefined);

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
    <b><i v-if="waiting" class="waiting" title="Waiting for your review" />{{ isMap ? '⎇ ' : '' }}{{ card.artifact.title }}</b>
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
.waiting {
  display: inline-block;
  width: 7px;
  height: 7px;
  margin: 0 5px 1px 0;
  border-radius: 50%;
  background: var(--accent);
  vertical-align: middle;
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
