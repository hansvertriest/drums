<script setup lang="ts">
import type { AgentId } from '@drums/protocol';
import { computed, ref } from 'vue';
import { useDismiss } from '../../composables/useDismiss';
import { DELIVERY_TEXT, deliveryOf } from '../../orchestration/send';
import { useAgents } from '../../stores/agents';
import { useOrchestration } from '../../stores/orchestration';
import { useTasks } from '../../stores/tasks';
import { useUi } from '../../stores/ui';
import StatusDot from './StatusDot.vue';

/**
 * A recipient chip, "To: Designer ▾", and its picker (spec §2, §5.2): every open agent with its
 * role, task and status, and what sending to it does. The composer and each Send group use it.
 * On phones the picker is a bottom sheet.
 */
const props = defineProps<{ to: AgentId | undefined; picked?: boolean; prefix?: string }>();
const emit = defineEmits<{ pick: [AgentId] }>();

const agents = useAgents();
const tasks = useTasks();
const orchestration = useOrchestration();
const ui = useUi();
const open = ref(false);
const menu = ref<HTMLElement>();
const id = `recipients-${Math.random().toString(36).slice(2, 8)}`;
useDismiss(menu, `[data-recipient="${id}"]`, () => (open.value = false));

const label = computed(() => `${props.prefix ? `${props.prefix} ` : ''}${props.to ? agents.nameOf(props.to) : '–'}`);
const rows = computed(() =>
  agents.open.map((agent) => {
    const task = agent.task ? tasks.tasks.find((entry) => entry.id === agent.task) : undefined;
    return { agent, task, delivery: DELIVERY_TEXT[deliveryOf(agent)] };
  }),
);

const pick = (agent: AgentId) => {
  open.value = false;
  emit('pick', agent);
};
const addAgent = () => {
  open.value = false;
  ui.addAgentOpen = true;
};
</script>

<template>
  <span class="recipient">
    <button type="button" class="recipient-chip" :class="{ picked }" :data-recipient="id" aria-haspopup="menu" :aria-expanded="open" @click="open = !open">
      {{ label }} <span aria-hidden="true">▾</span>
    </button>
    <div v-if="open" class="menu-scrim" @click="open = false" />
    <div v-if="open" ref="menu" class="menu" role="menu" aria-label="Recipient">
      <h4 class="phone-only">Send to</h4>
      <button v-for="{ agent, task, delivery } in rows" :key="agent.id" type="button" role="menuitemradio" :aria-checked="agent.id === to" class="row" @click="pick(agent.id)">
        <StatusDot :status="agent.status" />
        <span class="who"><b>{{ agent.name }}</b> <small>{{ agent.role }}<template v-if="task"> · {{ task.id }} {{ task.title }}</template></small></span>
        <span class="what">{{ agent.status }} · {{ delivery }}</span>
      </button>
      <button v-if="!orchestration.orchestrated" type="button" role="menuitem" class="row add" @click="addAgent">+ New agent</button>
    </div>
  </span>
</template>

<style scoped>
.recipient {
  position: relative;
  display: inline-block;
}
.recipient-chip {
  height: 24px;
  padding: 0 8px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--surface);
  color: var(--ink);
  font-size: 12px;
  white-space: nowrap;
}
.recipient-chip.picked {
  border-color: var(--accent);
  background: var(--accent-soft);
  color: var(--accent);
}
.menu {
  position: absolute;
  z-index: 50;
  left: 0;
  bottom: calc(100% + 4px);
  display: grid;
  min-width: 300px;
  max-width: 380px;
  padding: 4px;
  border-radius: 10px;
  background: var(--surface);
  box-shadow:
    0 10px 32px var(--shadow),
    0 0 0 1px var(--line);
}
/* In a panel near the top, it opens down. */
:global(.panel) .menu {
  top: calc(100% + 4px);
  bottom: auto;
}
.row {
  display: grid;
  grid-template-columns: auto 1fr;
  align-items: center;
  gap: 2px 8px;
  padding: 6px 8px;
  border: 0;
  border-radius: 8px;
  background: none;
  text-align: left;
  font-size: 13px;
}
.row:hover,
.row[aria-checked='true'] {
  background: var(--surface-2);
}
.who {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
small,
.what {
  color: var(--muted);
  font-size: 12px;
}
.what {
  grid-column: 2;
}
.add {
  display: block;
  color: var(--accent);
}
.menu-scrim {
  display: none;
}
@media (max-width: 900px) {
  .menu-scrim {
    display: block;
    position: fixed;
    z-index: 49;
    inset: 0;
    background: var(--shadow);
  }
  .menu,
  :global(.panel) .menu {
    position: fixed;
    inset: auto 0 0 0;
    min-width: 0;
    max-width: none;
    max-height: 70%;
    overflow: auto;
    padding: 12px 12px calc(16px + env(safe-area-inset-bottom, 0px));
    border-radius: 18px 18px 0 0;
    box-shadow: 0 -8px 32px var(--shadow);
  }
  .menu::before {
    content: '';
    display: block;
    width: 36px;
    height: 4px;
    margin: 0 auto 8px;
    border-radius: 2px;
    background: var(--line);
  }
  h4 {
    margin: 0 8px 6px;
    font-size: 14px;
    font-weight: 600;
  }
  .row {
    padding: 10px 8px;
  }
}
</style>
