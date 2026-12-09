import type { AgentId, TaskId } from '@drums/protocol';
import { computed, reactive, watch } from 'vue';
import { useAgents } from '../stores/agents';
import { useArtifacts } from '../stores/artifacts';
import { usePickedRecipient } from '../stores/recipient';
import { useSheet } from '../stores/sheet';
import { useTasks } from '../stores/tasks';
import { useOpenNode } from './useOpenNode';

/**
 * Who the composer talks to (spec §2): the latest editor of the artifact on top of the sheet,
 * else the open node's agent, else the Orchestrator. A recipient the user picked holds until
 * another node or artifact opens.
 */
export function useRecipient() {
  const agents = useAgents();
  const artifacts = useArtifacts();
  const sheet = useSheet();
  const tasks = useTasks();
  const node = useOpenNode();
  const store = usePickedRecipient();
  const picked = computed(() => store.picked);

  const isOpenAgent = (id: AgentId | undefined) => id !== undefined && agents.open.some((agent) => agent.id === id);
  const fallback = computed<AgentId | undefined>(() => {
    const top = sheet.top;
    if (top?.kind === 'artifact') {
      const by = artifacts.artifacts.find((artifact) => artifact.id === top.id)?.versions.at(-1)?.by;
      if (isOpenAgent(by)) return by;
    }
    return node.target.value?.id;
  });
  const id = computed(() => (isOpenAgent(picked.value) ? picked.value : fallback.value));
  const agent = computed(() => agents.open.find((entry) => entry.id === id.value));
  /** Picked by the user, and not what it would be anyway. */
  const isPicked = computed(() => isOpenAgent(picked.value) && picked.value !== fallback.value);
  /** A task without a live agent, sent along to the Orchestrator. */
  const about = computed<TaskId | undefined>(() => (id.value === node.orchestrator.value?.id ? node.about.value : undefined));

  const pick = (next: AgentId) => {
    store.picked = next;
  };
  watch([() => tasks.selectedId, () => agents.currentId, () => (sheet.top?.kind === 'artifact' ? sheet.top.id : sheet.top?.kind)], () => store.reset());

  return reactive({ id, agent, isPicked, about, pick });
}

