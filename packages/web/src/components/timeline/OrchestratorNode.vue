<script setup lang="ts">
import type { Agent } from '@drums/protocol';
import { computed } from 'vue';
import { useOpenNode } from '../../composables/useOpenNode';
import type { NodeArtifacts as Artifacts } from '../../orchestration/timeline';
import { useAnswers } from '../../stores/answers';
import { useSheet } from '../../stores/sheet';
import { useThreads } from '../../stores/threads';
import { useUi } from '../../stores/ui';
import { useWorkspaces } from '../../stores/workspaces';
import StatusDot from '../shared/StatusDot.vue';
import NodeArtifacts from './NodeArtifacts.vue';

/**
 * At the top of the spine: the orchestrator and its own artifacts (plan, comparisons, retrospective).
 * One line until you open it, so a long list of cards stays out of the way. Its messages are on the spine.
 */
const props = defineProps<{ agent: Agent; artifacts?: Artifacts | undefined }>();
const answers = useAnswers();
const sheet = useSheet();
const threads = useThreads();
const ui = useUi();
const workspaces = useWorkspaces();
const node = useOpenNode();

const count = computed(() => props.artifacts?.cards.length ?? 0);
const open = computed(() => (workspaces.currentId ? ui.pinOpen[workspaces.currentId] === true : false));
const toggle = () => {
  node.home();
  if (workspaces.currentId) ui.pinOpen = { ...ui.pinOpen, [workspaces.currentId]: !open.value };
};

/** Cards that wait on the user's answers: a chip on the closed line, so nothing that needs you is hidden. */
const needsYou = computed(() =>
  (props.artifacts?.cards ?? []).map((card) => ({ card, pending: answers.pendingFor(card.artifact.id).length })).filter((row) => row.pending > 0),
);

/** A plan gate to approve, or a question to the user. */
const waiting = computed(() => {
  const rows = threads.permissions.filter((row) => row.agent === props.agent.id && row.status === 'pending').length;
  if (rows > 0) return `${rows} to approve`;
  return props.agent.status === 'input' ? 'a question' : undefined;
});
</script>

<template>
  <article class="pin" :class="{ waiting, open }" data-node="orchestrator">
    <div class="head">
      <button type="button" class="toggle" :aria-expanded="open" @click="toggle">
        <StatusDot class="small" :status="agent.status" />
        <b>{{ agent.name }}</b>
        <span class="count">· {{ count }} {{ count === 1 ? 'artifact' : 'artifacts' }} {{ open ? '▴' : '▾' }}</span>
      </button>
      <template v-if="!open">
        <button
          v-for="row in needsYou"
          :key="row.card.artifact.id"
          type="button"
          class="chip"
          :title="`${row.pending} answers not sent yet`"
          @click="sheet.openArtifact(row.card.artifact.id)"
        >
          {{ row.card.artifact.title }} <span class="pending">{{ row.pending }}</span>
        </button>
      </template>
      <button v-if="open" type="button" class="told" title="What drums sent the orchestrator, turn by turn" @click="sheet.openTold(agent.id)">What it was told</button>
      <span v-if="waiting" class="you">You · {{ waiting }}</span>
    </div>
    <NodeArtifacts v-if="open && artifacts" :node="artifacts" class="cards" />
  </article>
</template>

<style scoped>
.pin {
  margin-bottom: 10px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: color-mix(in srgb, var(--ink) 4%, var(--surface));
}
.pin.waiting {
  border-color: var(--mod);
}
.head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 8px;
  padding: 4px 10px;
  font-size: 13px;
}
.toggle {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  padding: 2px 0;
  border: 0;
  background: none;
  font-size: inherit;
  text-align: left;
}
.count {
  color: var(--muted);
}
.told {
  margin-left: auto;
  padding: 1px 7px;
  border: 1px solid var(--line);
  border-radius: 4px;
  background: none;
  color: var(--muted);
  font-size: 11px;
  white-space: nowrap;
}
/* 44px on any touch screen, and on a narrow one however it is driven. */
@media (max-width: 900px), (pointer: coarse) {
  .told {
    min-height: 44px;
    padding: 0 10px;
  }
}
.chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 220px;
  padding: 1px 8px;
  overflow: hidden;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: var(--surface);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.chip .pending {
  padding: 0 5px;
  border-radius: 999px;
  background: var(--mod-bg);
  color: var(--mod);
  font-size: 11px;
}
.you {
  margin-left: auto;
  padding: 1px 8px;
  border-radius: 999px;
  background: var(--mod-bg);
  color: var(--mod);
  font-size: 12px;
  font-weight: 500;
}
.cards {
  padding: 0 10px 8px;
}
.small {
  width: 7px;
  height: 7px;
}
</style>
