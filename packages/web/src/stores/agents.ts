import type { Agent, AgentId, AgentStatus, HeldMessage } from '@drums/protocol';
import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import type { LiveModuleFactory } from '../live/registry';

export const useAgents = defineStore('agents', () => {
  /** Closed ones too, so their posts still name them. */
  const agents = ref<Agent[]>([]);
  const open = computed(() => agents.value.filter((agent) => !agent.closed));
  const currentId = ref<AgentId>();
  /** Messages and Sends waiting for an agent's turn to end, oldest first (spec §5.2). Shown from M29. */
  const held = ref<HeldMessage[]>([]);
  const current = computed(() => open.value.find((agent) => agent.id === currentId.value) ?? open.value[0]);

  const load = (next: Agent[], nextHeld: HeldMessage[] = []) => {
    agents.value = next;
    held.value = nextHeld;
    if (!open.value.some((agent) => agent.id === currentId.value)) currentId.value = open.value[0]?.id;
  };
  /** From the request or from the stream, whichever comes first. */
  const add = (agent: Agent) => {
    if (!agents.value.some((a) => a.id === agent.id)) agents.value.push(agent);
  };
  const setStatus = (id: AgentId, status: AgentStatus) => {
    const agent = agents.value.find((a) => a.id === id);
    if (agent) agent.status = status;
  };
  const close = (id: AgentId) => {
    const agent = agents.value.find((a) => a.id === id);
    if (agent) agent.closed = true;
    if (currentId.value === id) currentId.value = open.value[0]?.id;
  };
  const setHeld = (next: HeldMessage[]) => {
    held.value = next;
  };
  const nameOf = (id: AgentId) => agents.value.find((agent) => agent.id === id)?.name ?? '';

  return { agents, open, currentId, current, held, load, add, setStatus, close, setHeld, nameOf };
});

export const agentsLive: LiveModuleFactory = () => {
  const agents = useAgents();
  return {
    handlers: {
      'agent.added': (event) => agents.add(event.agent),
      'agent.status': (event) => agents.setStatus(event.agent, event.status),
      'agent.closed': (event) => agents.close(event.agent),
      // Usage is shown by the metrics read model (M13), not from single turns.
      'agent.turn': () => {},
      // Decisions show as posts in the thread; the log view comes with M12.
      'decision.added': () => {},
      'held.changed': (event) => agents.setHeld(event.held),
    },
    load: (state) => agents.load(state.workspace.agents, state.held),
  };
};
