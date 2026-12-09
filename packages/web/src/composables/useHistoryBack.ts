import { computed, onBeforeUnmount, onMounted, watch } from 'vue';
import { useSheet } from '../stores/sheet';
import { useTasks } from '../stores/tasks';
import { useWorkspaces } from '../stores/workspaces';
import { useOpenNode } from './useOpenNode';

/**
 * The browser's back button takes the same steps as Esc and ← (spec §2): from an artifact or the
 * map to the task you came from, from the task to the timeline. Each step in gets an entry in the
 * history; a step out by other means takes its entry back off, so back never lands on a stale one.
 * A workspace switch changes the hash: entries from before it are left alone.
 */
export function useHistoryBack(): void {
  const sheet = useSheet();
  const node = useOpenNode();
  const tasks = useTasks();
  const workspaces = useWorkspaces();

  /** How many steps in: the layers of the sheet, plus one for an open task. */
  const depth = computed(() => sheet.layers.length + (node.orchestrator.value && tasks.selectedId !== undefined ? 1 : 0));
  /** Entries this page pushed for the current workspace. */
  let pushed = 0;
  /** A `history.go` of our own is on its way: its popstate is no step. */
  let ignoring = false;
  /** Stepping back for a popstate: its entry is already gone. */
  let popping = false;

  // Another workspace, the first one included, starts afresh: the sheet and the task it resets
  // when its state arrives are no step back. Read here, not at setup, when none is loaded yet.
  watch(
    () => workspaces.currentId,
    () => {
      pushed = 0;
    },
    { flush: 'sync' },
  );

  watch(
    depth,
    (now, before) => {
      if (popping) return;
      if (now > before) {
        for (let step = before; step < now; step++) history.pushState({ drums: step + 1 }, '');
        pushed += now - before;
      } else if (now < before && pushed > 0) {
        const steps = Math.min(pushed, before - now);
        pushed -= steps;
        ignoring = true;
        history.go(-steps);
      }
    },
    // Synchronous, so a step back for a popstate is seen while `popping` holds.
    { flush: 'sync' },
  );

  const onPop = () => {
    if (ignoring) {
      ignoring = false;
      return;
    }
    if (pushed === 0) return;
    pushed--;
    popping = true;
    if (!sheet.back()) node.home();
    popping = false;
  };
  const onHash = () => {
    pushed = 0;
  };

  onMounted(() => {
    window.addEventListener('popstate', onPop);
    window.addEventListener('hashchange', onHash);
  });
  onBeforeUnmount(() => {
    window.removeEventListener('popstate', onPop);
    window.removeEventListener('hashchange', onHash);
  });
}
