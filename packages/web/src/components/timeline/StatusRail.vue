<script setup lang="ts">
import type { AgentId, TaskId } from '@drums/protocol';
import { computed, nextTick } from 'vue';
import { useOpenNode } from '../../composables/useOpenNode';
import { useAgents } from '../../stores/agents';
import { useSheet } from '../../stores/sheet';
import { useTasks } from '../../stores/tasks';
import StatusDot from '../shared/StatusDot.vue';

/**
 * The timeline while the sheet is expanded (⤢, spec §2): one status dot per node, top to bottom
 * as on the timeline. A dot shrinks the sheet back and opens its node.
 */
const agents = useAgents();
const sheet = useSheet();
const tasks = useTasks();
const node = useOpenNode();

type Dot = { key: string; label: string; status: string | undefined; task?: TaskId; agent?: AgentId; home?: true };

const dots = computed<Dot[]>(() => {
  const orchestrator = node.orchestrator.value;
  if (!orchestrator) return agents.open.map((agent) => ({ key: agent.id, label: agent.name, status: agent.status, agent: agent.id }));
  const loose = agents.open.filter((agent) => !agent.task && agent.id !== orchestrator.id);
  return [
    { key: orchestrator.id, label: orchestrator.name, status: orchestrator.status, home: true },
    ...tasks.tasks.map((task) => ({
      key: task.id,
      label: `${task.agent ? agents.nameOf(task.agent) : task.role} · ${task.id}: ${task.title}`,
      status: task.status,
      task: task.id,
      ...(task.agent ? { agent: task.agent } : {}),
    })),
    ...loose.map((agent) => ({ key: agent.id, label: agent.name, status: agent.status, agent: agent.id })),
  ];
});

const isOpen = (dot: Dot) => (dot.home ? tasks.selectedId === undefined : node.isOpen(dot));

const pick = (dot: Dot) => {
  sheet.expanded = false;
  if (dot.home) node.home();
  else if (!node.isOpen(dot)) node.toggle(dot);
  const target = dot.home ? 'orchestrator' : dot.key;
  void nextTick(() =>
    [...document.querySelectorAll<HTMLElement>('[data-node]')].find((el) => el.dataset.node === target)?.scrollIntoView?.({ block: 'nearest' }),
  );
};
</script>

<template>
  <nav class="rail" aria-label="Timeline">
    <button
      v-for="dot in dots"
      :key="dot.key"
      type="button"
      class="spot"
      :class="{ open: isOpen(dot) }"
      :aria-label="dot.label"
      :aria-current="isOpen(dot) ? 'true' : undefined"
      :title="`${dot.label} (${dot.status})`"
      @click="pick(dot)"
    >
      <StatusDot :status="dot.status" />
    </button>
  </nav>
</template>

<style scoped>
.rail {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  min-height: 0;
  padding: 10px 0;
  overflow-y: auto;
  background: var(--surface);
}
.spot {
  display: grid;
  place-items: center;
  width: 28px;
  height: 24px;
  flex: none;
  border: 0;
  border-radius: 6px;
  background: none;
}
.spot:hover {
  background: var(--surface-2);
}
.spot.open {
  box-shadow: inset 0 0 0 2px color-mix(in srgb, var(--accent) 45%, transparent);
}
</style>
