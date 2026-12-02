<script setup lang="ts">
import { computed, ref } from 'vue';
import { useAgents } from '../../stores/agents';
import { useTasks } from '../../stores/tasks';
import { useThreads } from '../../stores/threads';
import { useUi } from '../../stores/ui';
import Composer from '../chat/Composer.vue';
import Thread from '../chat/Thread.vue';
import StatusDot from '../shared/StatusDot.vue';
import TaskTimeline from './TaskTimeline.vue';
import TaskTree from './TaskTree.vue';
import TreeSummary from './TreeSummary.vue';

const agents = useAgents();
const tasks = useTasks();
const threads = useThreads();
const ui = useUi();
const folded = ref(false);
const view = ref<'tree' | 'timeline'>('tree');

/** The one agent not started for a task. */
const orchestrator = computed(() => agents.agents.find((agent) => !agent.task && !agent.closed));
/** The thread on screen: the selected task's agent, read-only, or the orchestrator's. */
const shown = computed(() => tasks.selected?.agent ?? orchestrator.value?.id);

/** Gate rows to answer, or a question to the user: what the "You" node says. */
const waitingOnYou = computed(() => {
  const id = orchestrator.value?.id;
  const rows = threads.permissions.filter((row) => row.agent === id && row.status === 'pending').length;
  if (rows > 0) return `${rows} to approve`;
  return orchestrator.value?.status === 'input' ? 'a question' : undefined;
});
</script>

<template>
  <div class="orchestrator">
    <div class="head">
      <button type="button" class="fold" :aria-expanded="!folded" :aria-label="folded ? 'Show the tasks' : 'Fold the tasks'" @click="folded = !folded">
        <StatusDot v-if="orchestrator" class="small" :status="orchestrator.status" />Orchestrator<span aria-hidden="true">{{ folded ? '▸' : '▾' }}</span>
      </button>
      <div class="views" role="tablist" aria-label="View">
        <button type="button" role="tab" :aria-selected="view === 'tree'" @click="view = 'tree'">Tree</button>
        <button type="button" role="tab" :aria-selected="view === 'timeline'" @click="view = 'timeline'">Timeline</button>
      </div>
      <button type="button" class="icon-button" aria-label="Steps" title="Steps" :aria-pressed="ui.showSteps" @click="ui.showSteps = !ui.showSteps">
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M3 4h2M3 8h2M3 12h2M7.5 4H13M7.5 8H13M7.5 12H13" /></svg>
      </button>
    </div>
    <TreeSummary v-if="folded" :waiting-on-you="waitingOnYou" />
    <TaskTimeline v-else-if="view === 'timeline'" />
    <TaskTree v-else :waiting-on-you="waitingOnYou" />
    <nav v-if="tasks.selected" class="crumbs" aria-label="Where you are">
      <button type="button" @click="tasks.selectedId = undefined">← Orchestrator</button>
      <span>{{ tasks.selected.id }} · {{ tasks.selected.title }}</span>
    </nav>
    <Thread :agent="shown" />
    <Composer v-if="orchestrator" :to="orchestrator.id" :about="tasks.selectedId" />
  </div>
</template>

<style scoped>
.orchestrator {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
}
.head {
  display: flex;
  flex: none;
  align-items: center;
  gap: 8px;
  height: 40px;
  padding: 0 8px;
}
.fold {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 1;
  padding: 4px 6px;
  border: 0;
  background: none;
  font-weight: 600;
  text-align: left;
}
.views {
  display: flex;
  padding: 2px;
  border-radius: 8px;
  background: var(--surface-2);
}
.views button {
  padding: 2px 8px;
  border: 0;
  border-radius: 6px;
  background: none;
  font-size: 12px;
}
.views button[aria-selected='true'] {
  background: var(--surface);
}
.crumbs {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 12px;
  font-size: 12.5px;
  color: var(--muted);
}
.crumbs button {
  padding: 0;
  border: 0;
  background: none;
  color: var(--accent);
}
.crumbs span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
