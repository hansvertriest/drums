import { onBeforeUnmount, onMounted, type Ref } from 'vue';

/**
 * Closes a panel on Esc and on a click outside it. `trigger` selects what opens it: that toggles
 * by itself. A click inside an artifact never reaches this page, so focus entering a frame counts too.
 * `panel` is only there while the panel is open: closed, it lets every key and click pass, so an
 * always-mounted owner (a chip, a menu) never takes an Esc meant for the side sheet's Esc stack.
 * `keepOnFrameFocus` leaves it open when focus enters a frame: Send, answered in the artifact behind it.
 */
export function useDismiss(
  panel: Ref<HTMLElement | undefined>,
  trigger: string,
  close: () => void,
  options: { keepOnFrameFocus?: boolean } = {},
): void {
  const onClick = (event: MouseEvent) => {
    if (!panel.value) return;
    const target = event.target;
    if (target instanceof Element && (panel.value?.contains(target) || target.closest(trigger))) return;
    close();
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || !panel.value || event.defaultPrevented) return;
    close();
    // This Esc was closing the panel: the side sheet's Esc stack takes no step of its own.
    event.preventDefault();
  };
  /** The frame only becomes the active element once the blur is over. */
  const onBlur = () =>
    setTimeout(() => {
      if (panel.value && document.activeElement instanceof HTMLIFrameElement) close();
    });

  onMounted(() => {
    document.addEventListener('click', onClick, true);
    document.addEventListener('keydown', onKey);
    if (!options.keepOnFrameFocus) window.addEventListener('blur', onBlur);
  });
  onBeforeUnmount(() => {
    document.removeEventListener('click', onClick, true);
    document.removeEventListener('keydown', onKey);
    window.removeEventListener('blur', onBlur);
  });
}
