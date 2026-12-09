import type { WorkspaceSummary } from '@drums/protocol';
import { computed } from 'vue';
import { useWorkspaces } from '../stores/workspaces';

const STATUS_LABEL: Record<string, string> = {
  input: 'Needs input',
  review: 'Ready for review',
  running: 'Running',
  idle: 'Idle',
};

/** What a workspace is called on screen: its title, or its goal if it has none. */
export const workspaceName = ({ title, goal }: Pick<WorkspaceSummary, 'title' | 'goal'>) => title ?? goal;

/** What the headings say about the open workspace, wherever they sit. */
export function useWorkspaceSummary() {
  const workspaces = useWorkspaces();

  const name = computed(() => (workspaces.current ? workspaceName(workspaces.current) : 'drums'));
  const status = computed(() => workspaces.current?.status);
  const statusLabel = computed(() => status.value && STATUS_LABEL[status.value]);

  return { name, status, statusLabel };
}
