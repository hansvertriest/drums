import type { AgentId, TaskId } from '@drums/protocol';
import { computed } from 'vue';
import { useAgents } from '../stores/agents';
import { useOrchestration } from '../stores/orchestration';
import { useTasks } from '../stores/tasks';

/**
 * Which node of the timeline is open, and so who the composer talks to (spec §2). With an
 * orchestrator: the open task's agent, or the orchestrator when none is open or the task has no
 * live agent (then the message is about that task). Without one: the open agent.
 */
export function useOpenNode() {
  const agents = useAgents();
  const tasks = useTasks();
  const orchestration = useOrchestration();

  /** The one agent not started for a task, in an orchestrated workspace. */
  const orchestrator = computed(() => (orchestration.orchestrated ? agents.agents.find((agent) => !agent.task && !agent.closed) : undefined));
  const taskAgent = computed(() => {
    const id = tasks.selected?.agent;
    return id ? agents.open.find((agent) => agent.id === id) : undefined;
  });
  const target = computed(() => (orchestrator.value ? (taskAgent.value ?? orchestrator.value) : agents.current));
  const about = computed<TaskId | undefined>(() => (orchestrator.value && tasks.selected && !taskAgent.value ? tasks.selected.id : undefined));

  const isOpen = (node: { task?: TaskId | undefined; agent?: AgentId | undefined }) =>
    orchestrator.value ? node.task !== undefined && tasks.selectedId === node.task : node.agent !== undefined && agents.current?.id === node.agent;

  /** Clicking an open node again closes it, back to the orchestrator. Without one, an agent stays open. */
  const toggle = (node: { task?: TaskId | undefined; agent?: AgentId | undefined }) => {
    if (orchestrator.value) tasks.selectedId = tasks.selectedId === node.task ? undefined : node.task;
    else if (node.agent) agents.currentId = node.agent;
  };
  const home = () => {
    tasks.selectedId = undefined;
  };

  return { orchestrator, target, about, isOpen, toggle, home };
}
