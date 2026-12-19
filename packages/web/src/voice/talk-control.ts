/**
 * @mechanic talk-control
 * @responsibility Turn the user holding the talk key or the hold-to-talk button into exactly one press and one release on the voice conversation.
 * @hides The key binding (Space with no modifier, only while focus is not in a text field, textarea, select or contenteditable, and with its default action suppressed so it does not click a focused button or scroll), ignoring key repeat, merging key and button into one hold, releasing when the window loses focus or the page is hidden (a keyup that never arrives must not leave the mic recording), and pointer capture so a drag off the button still releases.
 * @interface A browser composable, active only while a push-to-talk session is on: it binds the key itself and gives the button `hold()` and `letGo()`; it calls the conversation's `press()` and `release()` and exposes nothing else.
 * @dependsOn voice-conversation, voice-session
 * @rejected Key and pointer handlers in the voice bar component: the editable-focus rule, key repeat and the lost-keyup on blur would live in a view, and a second talk control (e.g. the pill or a shortcut elsewhere) would copy them.
 */
import { watch } from 'vue';
import type { VoiceConversation } from './voice-conversation';

/** Where Space types or picks something: it is the user's there, not the talk key. */
const EDITABLE = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';

const isTalkKey = (event: KeyboardEvent) => event.code === 'Space' || event.key === ' ';
const inEditable = (target: EventTarget | null) => target instanceof Element && !!target.closest(EDITABLE);

export function useTalkControl(
  conversation: Pick<VoiceConversation, 'agent' | 'mode' | 'press' | 'release'>,
  on: { window: Window; document: Document } = { window, document },
) {
  let key = false;
  let button = false;
  let pressed = false;

  /** Key and button are one hold: pressed while either is down. */
  const update = () => {
    const down = key || button;
    if (down === pressed) return;
    pressed = down;
    if (down) conversation.press();
    else conversation.release();
  };

  const letGoOfAll = () => {
    key = false;
    button = false;
    update();
  };

  const keydown = (event: KeyboardEvent) => {
    if (!isTalkKey(event) || event.isComposing) return;
    if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
    if (inEditable(event.target)) return;
    // Not a click on a focused button, not a scroll.
    event.preventDefault();
    if (event.repeat || key) return;
    key = true;
    update();
  };
  const keyup = (event: KeyboardEvent) => {
    if (!isTalkKey(event) || !key) return;
    // A focused button clicks on Space's keyup.
    event.preventDefault();
    key = false;
    update();
  };
  const visibility = () => {
    if (on.document.hidden) letGoOfAll();
  };

  const bind = () => {
    on.window.addEventListener('keydown', keydown, true);
    on.window.addEventListener('keyup', keyup, true);
    on.window.addEventListener('blur', letGoOfAll);
    on.document.addEventListener('visibilitychange', visibility);
  };
  const unbind = () => {
    on.window.removeEventListener('keydown', keydown, true);
    on.window.removeEventListener('keyup', keyup, true);
    on.window.removeEventListener('blur', letGoOfAll);
    on.document.removeEventListener('visibilitychange', visibility);
    letGoOfAll();
  };

  const stopWatching = watch(
    () => !!conversation.agent.value && conversation.mode.value === 'push-to-talk',
    (active) => (active ? bind() : unbind()),
    { immediate: true },
  );

  return {
    /** The hold-to-talk button went down: captures the pointer, so letting go anywhere ends the hold. */
    hold(event?: PointerEvent) {
      if (!conversation.agent.value || conversation.mode.value !== 'push-to-talk') return;
      if (event?.currentTarget instanceof Element) {
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
          /* A pointer already gone: its pointerup comes anyway. */
        }
      }
      button = true;
      update();
    },
    letGo() {
      button = false;
      update();
    },
    dispose() {
      stopWatching();
      unbind();
    },
  };
}

export type TalkControl = ReturnType<typeof useTalkControl>;
