import { onScopeDispose, ref, watch } from 'vue';
import { useArtifacts } from '../stores/artifacts';
import { useHubTabs } from '../stores/hub-tabs';
import { useReviewShelf } from '../stores/review-shelf';
import { useUi } from '../stores/ui';
import { useWorkspaces } from '../stores/workspaces';

/**
 * Rule r3: an artifact version on screen is seen. While the browser tab is visible, a workspace is the page, no session
 * tab is on top, and the open artifact shows the version the shelf is waiting on, it goes off the shelf through
 * `review-shelf`. A version that arrives while the tab is hidden is marked when the user comes back.
 */
/** @mechanic review-shelf */
export function useMarkSeenOnOpen() {
  const ui = useUi();
  const hubTabs = useHubTabs();
  const workspaces = useWorkspaces();
  const artifacts = useArtifacts();
  const shelf = useReviewShelf();
  const visible = ref(document.visibilityState === 'visible');
  const onVisibility = () => (visible.value = document.visibilityState === 'visible');
  document.addEventListener('visibilitychange', onVisibility);
  onScopeDispose(() => document.removeEventListener('visibilitychange', onVisibility));

  watch(
    () => {
      if (!visible.value || ui.page !== 'workspace' || hubTabs.activeSession) return undefined;
      const workspace = workspaces.currentId;
      const artifact = artifacts.currentId;
      if (!workspace || !artifact || !artifacts.isLatest) return undefined;
      const entry = shelf.entryFor(workspace, artifact);
      return entry && entry.version === artifacts.viewing ? entry : undefined;
    },
    (entry) => {
      if (entry) void shelf.markSeen(entry.workspace, entry.artifact, entry.version).catch(ui.report);
    },
    { immediate: true },
  );
}
