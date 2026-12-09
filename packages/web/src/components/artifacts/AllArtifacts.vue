<script setup lang="ts">
import { computed } from 'vue';
import { foldsMoved, groupByLatestEditor } from '../../orchestration/timeline';
import { useAgents } from '../../stores/agents';
import { useAnswers } from '../../stores/answers';
import { useArtifacts } from '../../stores/artifacts';
import { useTasks } from '../../stores/tasks';
import SheetBack from '../layout/SheetBack.vue';
import SheetControls from '../layout/SheetControls.vue';
import StatusDot from '../shared/StatusDot.vue';
import NodeArtifacts from '../timeline/NodeArtifacts.vue';

/** ▤: every artifact in the side sheet, grouped by latest editor as on the timeline (spec §2). */
const agents = useAgents();
const answers = useAnswers();
const artifacts = useArtifacts();
const tasks = useTasks();

/** In the order the agents came, the orchestrator first; agents with nothing to show are left out. */
const groups = computed(() => {
  const byAgent = groupByLatestEditor(artifacts.shown);
  return agents.agents
    .filter((agent) => byAgent.has(agent.id))
    .map((agent) => {
      const task = tasks.byAgent(agent.id);
      const node = byAgent.get(agent.id)!;
      const pending = node.cards.reduce((total, card) => total + answers.pendingFor(card.artifact.id).length, 0);
      return { agent, task, node, pending };
    });
});
</script>

<template>
  <section class="all" aria-label="All artifacts">
    <header class="bar">
      <SheetBack />
      <b class="title">▤ All artifacts</b>
      <span class="count">{{ artifacts.shown.length }}</span>
      <SheetControls class="end" />
    </header>
    <div class="groups">
      <p v-if="groups.length === 0" class="empty">No artifacts yet.</p>
      <section v-for="group in groups" :key="group.agent.id" class="group">
        <h3>
          <StatusDot class="small" :status="group.task?.status ?? group.agent.status" />
          {{ group.agent.name }}<template v-if="group.task"> · {{ group.task.id }}</template>
          <span v-if="group.pending" class="pending" :title="`${group.pending} answers not sent yet`">{{ group.pending }}</span>
        </h3>
        <NodeArtifacts :node="group.node" :fold-moved="foldsMoved(group.task)" />
      </section>
    </div>
  </section>
</template>

<style scoped>
.all {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  background: var(--bg);
}
.bar {
  flex: none;
  display: flex;
  align-items: center;
  gap: 8px;
  height: 48px;
  padding: 0 8px 0 14px;
  background: var(--surface);
}
.title {
  font-size: 13.5px;
}
.count {
  color: var(--muted);
  font: 12px var(--mono);
}
.end {
  margin-left: auto;
}
.groups {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: grid;
  align-content: start;
  gap: 16px;
  padding: 14px;
}
.group {
  display: grid;
  gap: 6px;
}
h3 {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  font-size: 12.5px;
  font-weight: 600;
}
.pending {
  min-width: 16px;
  padding: 0 4px;
  border-radius: 8px;
  background: var(--mod-bg);
  color: var(--mod);
  font-size: 11px;
  text-align: center;
}
.empty {
  margin: 0;
  color: var(--muted);
}
</style>
