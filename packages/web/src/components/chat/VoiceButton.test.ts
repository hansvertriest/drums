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
    const mute = bar.get('.mute');
    await mute.trigger('click');
    expect(voice.muted).toBe(true);
    expect(mute.text()).toBe('Unmute');
    await bar.get('.end').trigger('click');
    expect(voice.agent).toBeUndefined();
    expect(bar.find('.voice-bar').exists()).toBe(false);
  });

  it('switches the mode, and shows the hold-to-talk button only in push to talk', async () => {
    useAgents().load([{ id: 'a1', name: 'Coder 1' } as never]);
    const voice = useVoice();
    const setMode = vi.spyOn(voice, 'setMode').mockImplementation((mode) => void (voice.mode = mode));
    voice.agent = 'a1';
    const bar = mount(VoiceBar);
    expect(bar.get('.hands-free').attributes('aria-pressed')).toBe('true');
    expect(bar.find('.talk').exists()).toBe(false);
    await bar.get('.push-to-talk').trigger('click');
    expect(setMode).toHaveBeenCalledWith('push-to-talk');
    expect(bar.get('.push-to-talk').attributes('aria-pressed')).toBe('true');
    expect(bar.get('.talk').text()).toContain('Hold to talk');
    expect(bar.get('.talk').text()).toContain('Space');
  });

  it('hands the hold-to-talk button to the talk control, and shows the hold', async () => {
    useAgents().load([{ id: 'a1', name: 'Coder 1' } as never]);
    const voice = useVoice();
    voice.agent = 'a1';
    voice.mode = 'push-to-talk';
    const hold = vi.spyOn(voice, 'hold').mockImplementation(() => void (voice.held = true));
    const letGo = vi.spyOn(voice, 'letGo').mockImplementation(() => void (voice.held = false));
    const bar = mount(VoiceBar);
    await bar.get('.talk').trigger('pointerdown');
    expect(hold).toHaveBeenCalledOnce();
    expect(bar.get('.voice-bar').classes()).toContain('held');
    expect(bar.get('.talk').text()).toContain('Let go to send');
    await bar.get('.talk').trigger('pointerup');
    expect(letGo).toHaveBeenCalledOnce();
    expect(bar.get('.voice-bar').classes()).not.toContain('held');
  });
});
