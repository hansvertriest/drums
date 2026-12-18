import { mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../api/client';
import { useAgents } from '../../stores/agents';
import { useVoice } from '../../stores/voice';
import TalkingPill from './TalkingPill.vue';

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A voice session with a1, its reply read by a browser voice that never finishes; the stop paths spied on. */
async function talking() {
  useAgents().load([{ id: 'a1', name: 'Coder 1' } as never]);
  const voice = useVoice();
  voice.agent = 'a1';
  const stopTalking = vi.spyOn(voice, 'stopTalking');
  const stopTurn = vi.spyOn(api, 'stop').mockResolvedValue(undefined as never);
  const pill = mount(TalkingPill);
  const speak = async () => {
    voice.landed({ kind: 'note', seq: 1, agent: 'a1', at: '2026-01-01T10:00:00.000Z', title: 'Reply', message: 'A long reply.' });
    await flush();
  };
  return { voice, pill, speak, stopTalking, stopTurn };
}

beforeEach(() => {
  setActivePinia(createPinia());
  vi.stubGlobal('speechSynthesis', { speak: vi.fn(), cancel: vi.fn() });
  vi.stubGlobal('SpeechSynthesisUtterance', class {
    onend: (() => void) | null = null;
    onerror: (() => void) | null = null;
    constructor(readonly text: string) {}
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('the talking pill', () => {
  it('shows only while a reply is read aloud, naming who talks', async () => {
    const { pill, speak } = await talking();
    expect(pill.find('button').exists()).toBe(false);
    await speak();
    const button = pill.get('button');
    expect(button.text()).toContain('Coder 1');
    expect(button.attributes('aria-label')).toBe('Stop Coder 1 talking');
    pill.unmount();
  });

  it('stops the talking on a tap, without stopping the turn', async () => {
    const { pill, speak, stopTalking, stopTurn } = await talking();
    await speak();
    await pill.get('button').trigger('click');
    expect(stopTalking).toHaveBeenCalledOnce();
    expect(stopTurn).not.toHaveBeenCalled();
    expect(speechSynthesis.cancel).toHaveBeenCalled();
    expect(pill.find('button').exists()).toBe(false);
    pill.unmount();
  });

  it('stops the talking on Escape, before anything else hears the key', async () => {
    const { pill, speak, stopTalking, stopTurn } = await talking();
    await speak();
    const other = vi.fn();
    document.addEventListener('keydown', other);
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await flush();
    expect(stopTalking).toHaveBeenCalledOnce();
    expect(stopTurn).not.toHaveBeenCalled();
    expect(other).not.toHaveBeenCalled();
    expect(pill.find('button').exists()).toBe(false);
    document.removeEventListener('keydown', other);
    pill.unmount();
  });

  it('leaves Escape alone while nobody talks', async () => {
    const { pill, stopTalking } = await talking();
    const other = vi.fn();
    document.addEventListener('keydown', other);
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(stopTalking).not.toHaveBeenCalled();
    expect(other).toHaveBeenCalledOnce();
    document.removeEventListener('keydown', other);
    pill.unmount();
  });
});
