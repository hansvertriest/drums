import { nextTick } from 'vue';
import type { InboxItem } from '../orchestration/inbox';
import { useAgents } from '../stores/agents';
import { useOrchestration } from '../stores/orchestration';
import { useSheet } from '../stores/sheet';
import { useTasks } from '../stores/tasks';

const FLASH_MS = 1200;

/** Briefly marks a node of the timeline, after scrolling it into view. */
export function flashNode(key: string): void {
  const node = document.querySelector(`[data-node="${CSS.escape(key)}"]`);
  if (!(node instanceof HTMLElement)) return;
  node.scrollIntoView?.({ block: 'nearest' });
  node.classList.add('flash');
  setTimeout(() => node.classList.remove('flash'), FLASH_MS);
}

/**
 * Where a "Needs you" item goes (spec §2): its task's node (or, without an orchestrator, its
 * agent's) opens, the artifact or the map comes up in the sheet, and the node flashes. Esc goes back.
 */
export function useInboxNavigation() {
  const agents = useAgents();
  const tasks = useTasks();
  const sheet = useSheet();
  const orchestration = useOrchestration();

  return async (item: InboxItem) => {
    if (orchestration.orchestrated) tasks.selectedId = item.task;
    else agents.currentId = item.agent;
    if (item.kind === 'answers') sheet.openArtifact(item.artifact);
    else if (item.kind === 'question' && item.artifact) sheet.openArtifact(item.artifact);
    else if (item.kind === 'comments') sheet.openMap();
    await nextTick();
    flashNode(orchestration.orchestrated ? (item.task ?? 'orchestrator') : item.agent);
  };
}
