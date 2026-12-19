import { afterEach, describe, expect, it, vi } from 'vitest';
import { nextTick, ref } from 'vue';
import { useTalkControl } from './talk-control';
import type { VoiceMode } from './voice-mode-preference';

const made: Array<() => void> = [];
afterEach(() => {
  made.splice(0).forEach((dispose) => dispose());
  document.body.innerHTML = '';
});

function setup(mode: VoiceMode = 'push-to-talk') {
  const conversation = { agent: ref<string | undefined>('a1'), mode: ref<VoiceMode>(mode), press: vi.fn(), release: vi.fn() };
  const control = useTalkControl(conversation);
  made.push(control.dispose);
  return { conversation, control };
}

const key = (type: 'keydown' | 'keyup', init: KeyboardEventInit = {}, target: EventTarget = document.body) => {
  const event = new KeyboardEvent(type, { key: ' ', code: 'Space', bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
};

describe('the talk control', () => {
  it('turns holding Space into one press and one release, and suppresses its default', () => {
    const { conversation } = setup();
    const down = key('keydown');
    expect(down.defaultPrevented).toBe(true);
    key('keydown', { repeat: true });
    key('keydown', { repeat: true });
    expect(conversation.press).toHaveBeenCalledOnce();
    const up = key('keyup');
    expect(up.defaultPrevented).toBe(true);
    expect(conversation.release).toHaveBeenCalledOnce();
  });

  it('leaves Space alone in text fields, selects and contenteditable', () => {
    const { conversation } = setup();
    document.body.innerHTML = '<input id="i"><textarea id="t"></textarea><select id="s"></select><div contenteditable="true"><p id="c">x</p></div>';
    for (const id of ['i', 't', 's', 'c']) {
      const event = key('keydown', {}, document.getElementById(id)!);
      expect(event.defaultPrevented).toBe(false);
      key('keyup', {}, document.getElementById(id)!);
    }
    expect(conversation.press).not.toHaveBeenCalled();
    expect(conversation.release).not.toHaveBeenCalled();
  });

  it('leaves Space to focused buttons, links, interactive roles and dialogs', () => {
    const { conversation } = setup();
    document.body.innerHTML = `
      <button id="b">End</button><a id="a" href="#x">link</a><div id="r" role="button" tabindex="0">r</div>
      <div id="tab" role="tab" tabindex="0">t</div><div role="dialog"><p id="d">text in a dialog</p></div>
      <dialog open><span id="dl">x</span></dialog>`;
    for (const id of ['b', 'a', 'r', 'tab', 'd', 'dl']) {
      const event = key('keydown', {}, document.getElementById(id)!);
      expect(event.defaultPrevented, id).toBe(false);
      const up = key('keyup', {}, document.getElementById(id)!);
      expect(up.defaultPrevented, id).toBe(false);
    }
    expect(conversation.press).not.toHaveBeenCalled();
    expect(conversation.release).not.toHaveBeenCalled();
  });

  it('takes Space on non-interactive content and on the talk button itself', () => {
    const { conversation } = setup();
    document.body.innerHTML = '<p id="p">text</p><button id="talk" data-talk-button><span id="in">Hold</span></button>';
    for (const id of ['p', 'talk', 'in']) {
      expect(key('keydown', {}, document.getElementById(id)!).defaultPrevented, id).toBe(true);
      expect(key('keyup', {}, document.getElementById(id)!).defaultPrevented, id).toBe(true);
    }
    expect(conversation.press).toHaveBeenCalledTimes(3);
    expect(conversation.release).toHaveBeenCalledTimes(3);
  });

  it('ignores Space with a modifier and other keys', () => {
    const { conversation } = setup();
    key('keydown', { shiftKey: true });
    key('keydown', { ctrlKey: true });
    key('keydown', { key: 'a', code: 'KeyA' });
    expect(conversation.press).not.toHaveBeenCalled();
  });

  it('releases when the window loses focus or the page is hidden', () => {
    const { conversation } = setup();
    key('keydown');
    window.dispatchEvent(new Event('blur'));
    expect(conversation.release).toHaveBeenCalledOnce();
    // The keyup that comes later is not a second release, and a key repeat doesn't press again.
    key('keydown', { repeat: true });
    key('keyup');
    expect(conversation.release).toHaveBeenCalledOnce();
    expect(conversation.press).toHaveBeenCalledOnce();

    key('keydown');
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
    Reflect.deleteProperty(document, 'hidden');
    expect(conversation.release).toHaveBeenCalledTimes(2);
  });

  it('merges key and button into one hold', () => {
    const { conversation, control } = setup();
    key('keydown');
    control.hold();
    key('keyup');
    expect(conversation.release).not.toHaveBeenCalled();
    control.letGo();
    expect(conversation.press).toHaveBeenCalledOnce();
    expect(conversation.release).toHaveBeenCalledOnce();
  });

  it('captures the pointer on the button', () => {
    const { control } = setup();
    const button = document.createElement('button');
    button.setPointerCapture = vi.fn();
    const event = { currentTarget: button, pointerId: 7 } as unknown as PointerEvent;
    control.hold(event);
    expect(button.setPointerCapture).toHaveBeenCalledWith(7);
  });

  it('is active only during a push-to-talk session', async () => {
    const { conversation, control } = setup('hands-free');
    const down = key('keydown');
    expect(down.defaultPrevented).toBe(false);
    control.hold();
    expect(conversation.press).not.toHaveBeenCalled();
    conversation.mode.value = 'push-to-talk';
    await nextTick();
    key('keydown');
    expect(conversation.press).toHaveBeenCalledOnce();
    // The session ends while held: the hold is let go, and Space is the page's again.
    conversation.agent.value = undefined;
    await nextTick();
    expect(conversation.release).toHaveBeenCalledOnce();
    key('keyup');
    expect(key('keydown').defaultPrevented).toBe(false);
  });
});
