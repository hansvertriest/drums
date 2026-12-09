<script setup lang="ts">
import type { Agent, Task } from '@drums/protocol';
import { computed } from 'vue';
import { useOpenNode } from '../../composables/useOpenNode';
import { formatUsd } from '../../format';
import type { NodeArtifacts as Artifacts } from '../../orchestration/timeline';
import { foldsMoved } from '../../orchestration/timeline';
import { useAgents } from '../../stores/agents';
import { useAnswers } from '../../stores/answers';
import { useArtifacts } from '../../stores/artifacts';
import { useMetrics } from '../../stores/metrics';
import { useThreads } from '../../stores/threads';
import { useUi } from '../../stores/ui';
import { useWorkspaces } from '../../stores/workspaces';
import { shortTime } from '../../time';
import Thread from '../chat/Thread.vue';
import StatusDot from '../shared/StatusDot.vue';
import NodeArtifacts from './NodeArtifacts.vue';

/**
 * A node of the timeline: a task (with its agent once it runs), or, without an orchestrator, an
 * agent. Open, it shows the agent's thread and the artifacts it edited last.
 */
const props = defineProps<{ task?: Task | undefined; agent?: Agent | undefined; artifacts?: Artifacts | undefined }>();
const agents = useAgents();
const answers = useAnswers();
const artifactStore = useArtifacts();
const metrics = useMetrics();
const threads = useThreads();
const workspaces = useWorkspaces();
const ui = useUi();
const node = useOpenNode();

const key = computed(() => ({ task: props.task?.id, agent: props.agent?.id ?? props.task?.agent }));
const open = computed(() => node.isOpen(key.value));
const agentId = computed(() => props.agent?.id ?? props.task?.agent);
const status = computed(() => props.task?.status ?? props.agent?.status);
const name = computed(() => (agentId.value ? agents.nameOf(agentId.value) : props.task?.role));

/** What the status says; a task the usage limit paused says until when, as the server stored it. */
const statusText = computed(() => {
  const task = props.task;
  if (!task) return props.agent?.status;
  const waiting = task.waitingFor;
  if (task.status !== 'waiting' || waiting?.kind !== 'limit') return task.status;
  return waiting.until ? `paused until ${shortTime(waiting.until)}` : 'paused by the usage limit';
});

/** What the task cost so far, as the server computed it. */
const spent = computed(() => (props.task ? metrics.metrics?.byTask.find((entry) => entry.task === props.task!.id) : undefined));
const cardCount = computed(() => props.artifacts?.cards.length ?? 0);
const pending = computed(() => props.artifacts?.cards.reduce((total, card) => total + answers.pendingFor(card.artifact.id).length, 0) ?? 0);
/** A code task: its agent made a checkpoint of the branch. */
const code = computed(() => agentId.value !== undefined && threads.posts.some((post) => post.agent === agentId.value && post.kind === 'checkpoint'));
const branchMap = computed(() => artifactStore.artifacts.find((artifact) => artifact.renderer === 'branch-map'));

const close = () => {
  const agent = props.agent;
  if (!agent || !window.confirm(`Close ${agent.name}? Its session stops. What it posted and its artifacts stay.`)) return;
  void workspaces.closeAgent(agent.id).catch(ui.report);
};
</script>

<template>
  <article class="node" :class="[status, { open, input: status === 'input' || (task?.status === 'waiting' && task.waitingFor?.kind === 'question') }]" :data-node="task?.id ?? agent?.id">
    <header>
      <button type="button" class="head" :aria-expanded="open" @click="node.toggle(key)">
        <StatusDot class="small" :status="status" />
        <b class="who">{{ name }}<template v-if="task"> · {{ task.id }}</template></b>
        <span v-if="task" class="title" :class="{ cancelled: task.status === 'cancelled' }">{{ task.title }}</span>
        <span class="meta">
          <span class="status">{{ statusText }}</span>
          <span v-if="task?.size" class="pill">{{ task.size }}</span>
          <span v-if="spent?.calls" class="cost">{{ formatUsd(spent.costUsd) }} · {{ spent.calls }} calls</span>
          <span v-if="cardCount" class="pill" :title="`${cardCount} artifacts`">▤ {{ cardCount }}</span>
          <span v-if="pending" class="pending" :title="`${pending} answers not sent yet`">{{ pending }}</span>
        </span>
      </button>
      <button v-if="code && branchMap" type="button" class="pill code" title="Branch map" @click="artifactStore.open(branchMap.id)">⎇</button>
      <button v-if="open && agent && !task" type="button" class="close" :aria-label="`Close ${agent.name}`" title="Close agent" @click="close">×</button>
    </header>
    <div v-if="open" class="body">
      <p v-if="task && !agentId" class="hint">Not started yet.</p>
      <Thread v-if="agentId" :agent="agentId" embedded />
      <NodeArtifacts v-if="artifacts" :node="artifacts" :fold-moved="foldsMoved(task)" />
    </div>
    <NodeArtifacts v-else-if="artifacts && artifacts.moved.length > 0 && cardCount === 0" :node="artifacts" :fold-moved="foldsMoved(task)" class="folded" />
  </article>
</template>

<style scoped>
.node {
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--surface);
}
.node.input {
  border-color: var(--mod);
}
.node.open {
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent) 45%, transparent);
}
header {
  display: flex;
  align-items: center;
  gap: 4px;
  padding-right: 6px;
}
.head {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 10px;
  border: 0;
  background: none;
  text-align: left;
  font-size: 13px;
}
.who {
  flex: none;
  font-weight: 600;
  white-space: nowrap;
}
.title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.title.cancelled {
  color: var(--muted);
  text-decoration: line-through;
}
.meta {
  flex: none;
  display: flex;
  align-items: center;
  gap: 6px;
  margin-left: auto;
  color: var(--muted);
  font-size: 11.5px;
  white-space: nowrap;
}
.pill {
  padding: 0 5px;
  border: 1px solid var(--line);
  border-radius: 4px;
  background: none;
  color: var(--ink);
  font-size: 11px;
  white-space: nowrap;
}
.code {
  padding: 1px 6px;
}
.pending {
  min-width: 16px;
  padding: 0 4px;
  border-radius: 8px;
  background: var(--mod-bg);
  color: var(--mod);
  font-weight: 600;
  text-align: center;
}
.close {
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: none;
  color: var(--muted);
  font-size: 15px;
}
.close:hover {
  background: var(--surface-2);
  color: var(--ink);
}
.body {
  display: grid;
  gap: 10px;
  padding: 4px 12px 12px;
  border-top: 1px solid var(--line);
}
.folded {
  padding: 0 10px 8px;
}
.hint {
  margin: 6px 0 0;
  color: var(--muted);
  font-size: 12.5px;
}
.small {
  width: 7px;
  height: 7px;
}
/* Narrow: size and cost drop out. */
@container timeline (max-width: 560px) {
  .cost,
  .pill:not(.code) {
    display: none;
  }
}
</style>
