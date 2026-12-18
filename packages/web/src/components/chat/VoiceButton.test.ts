import { mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAgents } from '../../stores/agents';
import { useSpeech } from '../../stores/speech';
import { useVoice } from '../../stores/voice';
import VoiceBar from './VoiceBar.vue';
import VoiceButton from './VoiceButton.vue';

beforeEach(() => {
  setActivePinia(createPinia());
  vi.stubGlobal('MediaRecorder', class {});
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: vi.fn() } });
});
afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'mediaDevices');
});

describe('the voice mode button', () => {
  it('is there only when the server can transcribe', async () => {
    const button = mount(VoiceButton, { props: { agent: 'a1' } });
    expect(button.find('button').exists()).toBe(false);
    useSpeech().transcribe = true;
    await button.vm.$nextTick();
    expect(button.find('button').exists()).toBe(true);
  });

  it('starts voice with the agent in the tap, and ends it on the next', async () => {
    useSpeech().transcribe = true;
    useAgents().load([{ id: 'a1', name: 'Coder 1' } as never]);
    const voice = useVoice();
    const start = vi.spyOn(voice, 'start').mockImplementation((agent: string) => void (voice.agent = agent));
    const stop = vi.spyOn(voice, 'stop').mockImplementation(() => void (voice.agent = undefined));
    const button = mount(VoiceButton, { props: { agent: 'a1' } });
    await button.get('button').trigger('click');
    expect(start).toHaveBeenCalledWith('a1');
    expect(button.get('button').attributes('aria-pressed')).toBe('true');
    await button.get('button').trigger('click');
    expect(stop).toHaveBeenCalled();
    expect(button.get('button').attributes('aria-pressed')).toBe('false');
  });

  it('is off for an agent the session is not with', async () => {
    useSpeech().transcribe = true;
    useVoice().agent = 'a2';
    const button = mount(VoiceButton, { props: { agent: 'a1' } });
    expect(button.get('button').attributes('aria-pressed')).toBe('false');
  });
});

describe('the voice bar', () => {
  it('shows nothing without a session', () => {
    expect(mount(VoiceBar).find('.voice-bar').exists()).toBe(false);
  });

  it('shows the state and who you talk with, and ends or mutes the session', async () => {
    useAgents().load([{ id: 'a1', name: 'Coder 1' } as never]);
    const voice = useVoice();
    voice.agent = 'a1';
    const bar = mount(VoiceBar);
    expect(bar.get('.voice-bar').text()).toContain('Starting…');
    expect(bar.get('.voice-bar').text()).toContain('voice with Coder 1');
    const [mute, end] = bar.findAll('button');
    await mute!.trigger('click');
    expect(voice.muted).toBe(true);
    expect(mute!.text()).toBe('Unmute');
    await end!.trigger('click');
    expect(voice.agent).toBeUndefined();
    expect(bar.find('.voice-bar').exists()).toBe(false);
  });
});
