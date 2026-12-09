import { parseFrameMessage } from '@drums/protocol';
import { onBeforeUnmount, onMounted } from 'vue';
import { useMap } from '../stores/map';
import { useSheet } from '../stores/sheet';
import { useTasks } from '../stores/tasks';
import { useOpenNode } from './useOpenNode';

/** Typing in a field: `m` is a letter there, not a key for the map. */
export function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
}

/**
 * The app's keys for the side sheet (spec §2): Esc goes back one step, from the map to the
 * artifact you came from to the timeline, then out of an open task node (as ← on phones), and `m` toggles the branch map. A menu or popover that
 * closes on Esc marks the event handled (`preventDefault`); listening on the window, after
 * the document's listeners, leaves that step to them. Keys pressed inside an artifact's frame
 * arrive as a message from its bridge.
 */
export function useEscStack(): void {
  const sheet = useSheet();
  const map = useMap();
  const tasks = useTasks();
  const node = useOpenNode();

  /** The last step: an open task's node closes, back to the timeline where it was. */
  const closeNode = (): boolean => {
    if (!node.orchestrator.value || tasks.selectedId === undefined) return false;
    node.home();
    return true;
  };

  const press = (key: string): boolean => {
    if (key === 'Escape') return sheet.back() || closeNode();
    if (key === 'm' && map.repos.length > 0) {
      sheet.toggleMap();
      return true;
    }
    return false;
  };

  const onKey = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
    if (event.key === 'm' && isTyping(event.target)) return;
    if (press(event.key)) event.preventDefault();
  };

  const onMessage = (event: MessageEvent) => {
    // Only frames on this page; their bridge can say no more than which key.
    if (!Array.from(document.querySelectorAll('iframe')).some((frame) => frame.contentWindow === event.source)) return;
    const message = parseFrameMessage(event.data);
    if (message?.type === 'key') press(message.key);
  };

  onMounted(() => {
    window.addEventListener('keydown', onKey);
    window.addEventListener('message', onMessage);
  });
  onBeforeUnmount(() => {
    window.removeEventListener('keydown', onKey);
    window.removeEventListener('message', onMessage);
  });
}
