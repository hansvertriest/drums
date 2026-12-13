<script setup lang="ts">
import type { PermissionRequest, Post, Step } from '@drums/protocol';
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { useOpenNode } from '../../composables/useOpenNode';
import { useSheet } from '../../stores/sheet';
import { buildTimeline, groupByLatestEditor } from '../../orchestration/timeline';
import { useAgents } from '../../stores/agents';
import { useArtifacts } from '../../stores/artifacts';
import { useTasks } from '../../stores/tasks';
import { useThreads } from '../../stores/threads';
import { useUi } from '../../stores/ui';
import { useWorkspaces } from '../../stores/workspaces';
import Composer from '../chat/Composer.vue';
import PermissionRow from '../chat/PermissionRow.vue';
import PostCard from '../chat/PostCard.vue';
import HeldRow from '../chat/HeldRow.vue';
import Breadcrumb from './Breadcrumb.vue';
import DoneFold from './DoneFold.vue';
import OrchestratorNode from './OrchestratorNode.vue';
import TaskNode from './TaskNode.vue';

/** Home (spec §2): one column of nodes, oldest first, with the composer below. */
const agents = useAgents();
const artifacts = useArtifacts();
const tasks = useTasks();
const threads = useThreads();
const ui = useUi();
const workspaces = useWorkspaces();
const node = useOpenNode();
const sheet = useSheet();
const scroller = ref<HTMLElement>();
const unfolded = ref(false);

/** Something the orchestrator said or asked: a spot on the spine between the tasks. */
type Message = { key: string; at: string; post?: Post; permission?: PermissionRequest; step?: Step };

const groups = computed(() => groupByLatestEditor(artifacts.shown));

const messages = computed<Message[]>(() => {
  const id = node.orchestrator.value?.id;
  if (!id) return [];
  return [
    // Its artifacts sit on the pinned node, so its version posts stay off the spine.
    ...threads.posts.filter((post) => post.agent === id && post.kind !== 'version').map((post) => ({ key: `p${post.seq}`, at: post.at, post })),
    ...threads.permissions.filter((request) => request.agent === id).map((permission) => ({ key: `r${permission.id}`, at: permission.at, permission })),
    ...threads.steps.filter((step) => step.agent === id && step.kind === 'error').map((step) => ({ key: `s${step.seq}`, at: step.at, step })),
  ];
});

const timeline = computed(() => buildTimeline(tasks.tasks, messages.value, unfolded.value ? Infinity : undefined));
const foldCount = computed(() => buildTimeline(tasks.tasks, messages.value).fold?.tasks.length ?? 0);
/** Agents with neither a task nor the orchestrator's role, as when one was added by hand. */
const loose = computed(() => agents.open.filter((agent) => !agent.task && agent.id !== node.orchestrator.value?.id));
const archived = computed(() => artifacts.artifacts.filter((artifact) => artifact.archived));
const showArchived = ref(false);
const restore = (id: string) => void workspaces.setArtifactArchived(id, false).catch(ui.report);
const orchestratorHeld = computed(() => agents.held.filter((message) => message.agent === node.orchestrator.value?.id));

/** Phones show an open task full-screen: its thread and artifacts, ← and the composer (spec §2). */
const focused = computed(() => node.orchestrator.value !== undefined && tasks.selected !== undefined);
const phone = () => window.matchMedia?.('(max-width: 900px)').matches === true;
const toEnd = () => {
  if (scroller.value) scroller.value.scrollTop = scroller.value.scrollHeight;
};

/** Where the timeline was, for ← to come back to on phones; a task opens at its latest. */
let homeScroll = 0;
watch(focused, (now) => {
  if (!scroller.value || !phone()) return;
  if (now) homeScroll = scroller.value.scrollTop;
  void nextTick(() => {
    if (scroller.value) scroller.value.scrollTop = now ? scroller.value.scrollHeight : homeScroll;
  });
});

/**
 * On desktop an open node expands in place: bring its end into view, so its latest message shows.
 * Back home, the timeline goes to its end again.
 */
watch(
  () => tasks.selectedId,
  (id) => {
    if (phone()) return;
    void nextTick(() => {
      const el = scroller.value;
      if (!el) return;
      if (!id) return toEnd();
      const open = el.querySelector(`[data-node="${CSS.escape(id)}"]`);
      if (!open) return;
      const box = el.getBoundingClientRect();
      const at = open.getBoundingClientRect();
      if (at.bottom > box.bottom || at.bottom < box.top) el.scrollTop += at.bottom - box.bottom;
    });
  },
);

/** The timeline opens at its end: on mount, and once a workspace switched to has loaded its posts and tasks. */
let opening = true;
watch(
  () => workspaces.currentId,
  () => {
    opening = true;
  },
);
onMounted(() => {
  toEnd();
  if (size.value > 0) opening = false;
});

/** Follow new entries while the end is in view. */
const size = computed(() => timeline.value.entries.length + threads.posts.length + threads.steps.length);
watch(size, (now) => {
  const el = scroller.value;
  const follow = opening || !el || el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  if (now > 0) opening = false;
  void nextTick(() => {
    if (follow) toEnd();
  });
});
</script>

<template>
  <section class="timeline" :class="{ beside: sheet.isOpen, focused }" aria-label="Timeline">
    <Breadcrumb />
    <div ref="scroller" class="scroll">
      <template v-if="node.orchestrator.value">
        <OrchestratorNode :agent="node.orchestrator.value" :artifacts="groups.get(node.orchestrator.value.id)" />
        <div class="spine">
          <DoneFold v-if="foldCount > 0" :count="foldCount" :open="unfolded" @toggle="unfolded = !unfolded" />
          <p v-if="tasks.tasks.length === 0 && messages.length === 0" class="empty">No tasks yet.</p>
          <template v-for="entry in timeline.entries" :key="entry.kind === 'task' ? entry.task.id : entry.message.key">
            <TaskNode v-if="entry.kind === 'task'" :task="entry.task" :agent="undefined" :artifacts="entry.task.agent ? groups.get(entry.task.agent) : undefined" />
            <div v-else class="message">
              <PostCard v-if="entry.message.post" :post="entry.message.post" />
              <PermissionRow v-else-if="entry.message.permission" :request="entry.message.permission" />
              <p v-else-if="entry.message.step?.kind === 'error'" class="error" role="alert">{{ entry.message.step.text }}</p>
            </div>
          </template>
          <TaskNode v-for="agent in loose" :key="agent.id" :agent="agent" :artifacts="groups.get(agent.id)" />
          <HeldRow v-for="message in orchestratorHeld" :key="message.id" :message="message" />
        </div>
      </template>
      <p v-else-if="node.awaitingGoal.value" class="empty">Say what this workspace is for. Your first message becomes its goal and starts the orchestrator.</p>
      <div v-else class="nodes">
        <TaskNode v-for="agent in agents.open" :key="agent.id" :agent="agent" :artifacts="groups.get(agent.id)" />
        <button type="button" class="add" @click="ui.addAgentOpen = true">+ Add agent</button>
      </div>
      <div v-if="archived.length > 0" class="archived">
        <button type="button" class="toggle" :aria-expanded="showArchived" @click="showArchived = !showArchived">
          {{ showArchived ? 'Hide archived' : `Archived (${archived.length})` }}
        </button>
        <template v-if="showArchived">
          <span v-for="artifact in archived" :key="artifact.id" class="row">
            {{ artifact.title }}
            <button type="button" :aria-label="`Restore ${artifact.title}`" title="Restore artifact" @click="restore(artifact.id)">↺</button>
          </span>
        </template>
      </div>
    </div>
    <Composer v-if="node.target.value || node.awaitingGoal.value" />
  </section>
</template>

<style scoped>
.timeline {
  container: timeline / inline-size;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  background: var(--surface);
}
.scroll {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 12px 16px 16px;
}
.spine,
.nodes {
  display: grid;
  /* One track that may shrink below its content: an auto track grows to the widest log line and cuts it off on phones. */
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
  max-width: 860px;
  margin: 0 auto;
}
.spine {
  position: relative;
  padding-left: 22px;
}
.spine::before {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 9px;
  border-left: 1px dashed var(--line);
}
.message {
  min-width: 0;
}
.empty {
  margin: 4px 0;
  color: var(--muted);
  font-size: 13px;
}
.error {
  margin: 0;
  padding: 7px 12px;
  border-radius: 9px;
  background: var(--del-bg);
  color: var(--del);
  font-size: 12.5px;
}
.add {
  justify-self: start;
  padding: 6px 12px;
  border: 1px dashed var(--line);
  border-radius: 8px;
  background: none;
  color: var(--muted);
  font-size: 13px;
}
.archived {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 10px;
  max-width: 860px;
  margin: 12px auto 0;
  color: var(--muted);
  font-size: 12px;
}
.archived button {
  padding: 0 4px;
  border: 0;
  background: none;
  color: inherit;
}
.archived button:hover,
.add:hover {
  color: var(--ink);
}
/* Narrow (spec §2): a task node's size and cost drop out under 560px, and beside the sheet at 1280 or below. */
@container timeline (max-width: 560px) {
  .scroll :deep(.wide-only) {
    display: none;
  }
}
@media (max-width: 1280px) {
  .beside :deep(.wide-only) {
    display: none;
  }
}
/* Phones: an open task takes the screen; the rest of the timeline waits behind ←. */
@media (max-width: 900px) {
  .focused .scroll {
    padding: 0;
  }
  .focused .scroll > :not(.spine),
  .focused .spine > :not(.node.open),
  .focused .spine::before {
    display: none;
  }
  .focused .spine {
    padding-left: 0;
  }
  .focused .spine > :deep(.node.open) {
    border: 0;
    border-radius: 0;
    box-shadow: none;
  }
  .focused .spine > :deep(.node.open > .body) {
    border-top: 0;
  }
}
</style>
