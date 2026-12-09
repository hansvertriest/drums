<script setup lang="ts">
import type { Agent } from '@drums/protocol';
import { computed } from 'vue';
import { useOpenNode } from '../../composables/useOpenNode';
import type { NodeArtifacts as Artifacts } from '../../orchestration/timeline';
import { useThreads } from '../../stores/threads';
import StatusDot from '../shared/StatusDot.vue';
import NodeArtifacts from './NodeArtifacts.vue';

/** Pinned to the top: the orchestrator and its own artifacts (plan, decision log). Its messages are on the spine. */
const props = defineProps<{ agent: Agent; artifacts?: Artifacts | undefined }>();
const threads = useThreads();
const node = useOpenNode();

/** A plan gate to approve, or a question to the user. */
const waiting = computed(() => {
  const rows = threads.permissions.filter((row) => row.agent === props.agent.id && row.status === 'pending').length;
  if (rows > 0) return `${rows} to approve`;
  return props.agent.status === 'input' ? 'a question' : undefined;
});
</script>

<template>
  <article class="pin" :class="{ waiting }" data-node="orchestrator">
    <button type="button" class="head" @click="node.home()">
      <StatusDot class="small" :status="agent.status" />
      <b>{{ agent.name }}</b>
      <span class="badge">pinned</span>
      <span v-if="waiting" class="you">You · {{ waiting }}</span>
    </button>
    <NodeArtifacts v-if="artifacts" :node="artifacts" class="cards" />
  </article>
</template>

<style scoped>
.pin {
  position: sticky;
  z-index: 3;
  top: 0;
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
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 7px 10px;
  border: 0;
  background: none;
  font-size: 13px;
  text-align: left;
}
.badge {
  padding: 0 4px;
  border: 1px solid var(--line);
  border-radius: 4px;
  color: var(--muted);
  font-size: 10px;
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
