import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { insertDictated } from '../../composables/dictation';
import { useSpeech } from '../../stores/speech';
import MicButton from './MicButton.vue';

/** A recorder that hands over one chunk when stopped, as browsers do. */
class FakeRecorder {
  static isTypeSupported = (type: string) => type === 'audio/mp4';
  state = 'inactive';
  mimeType: string;
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  constructor(_stream: unknown, options?: { mimeType?: string }) {
    this.mimeType = options?.mimeType ?? '';
  }
  start() {
    this.state = 'recording';
  }
  stop() {
    this.state = 'inactive';
    this.ondataavailable?.({ data: new Blob([new Uint8Array([1, 2])], { type: this.mimeType }) });
    this.onstop?.();
  }
}

const track = { stop: vi.fn() };
let fetchMock: ReturnType<typeof vi.fn>;
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

beforeEach(() => {
  setActivePinia(createPinia());
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('MediaRecorder', FakeRecorder);
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: vi.fn(async () => ({ getTracks: () => [track] })) } });
});
afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'mediaDevices');
});

describe('the mic button', () => {
  it('is hidden when the server has no Whisper server that answers', async () => {
    fetchMock.mockResolvedValue(reply({ available: false }));
    await useSpeech().check();
    const mic = mount(MicButton);
    expect(fetchMock).toHaveBeenCalledWith('/api/speech', undefined);
    expect(mic.find('button').exists()).toBe(false);
  });

  it('is shown when Whisper is available', async () => {
    fetchMock.mockResolvedValue(reply({ available: true }));
    await useSpeech().check();
    const mic = mount(MicButton);
    expect(mic.find('button[aria-label="Dictate"]').exists()).toBe(true);
  });

  it('is hidden when the browser cannot record, without asking the server', async () => {
    Reflect.deleteProperty(navigator, 'mediaDevices');
    fetchMock.mockResolvedValue(reply({ available: true }));
    await useSpeech().check();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mount(MicButton).find('button').exists()).toBe(false);
  });

  it('records on a tap, sends the recording on the next, and hands over what Whisper heard', async () => {
    fetchMock.mockResolvedValueOnce(reply({ available: true }));
    await useSpeech().check();
    const mic = mount(MicButton);
    await mic.find('button').trigger('click');
    await flushPromises();
    expect(mic.find('button').attributes('aria-label')).toBe('Stop dictating');
    fetchMock.mockResolvedValueOnce(reply({ text: 'hello drums' }));
    await mic.find('button').trigger('click');
    await flushPromises();
    const [path, init] = fetchMock.mock.calls.at(-1)! as [string, RequestInit];
    expect(path).toBe('/api/speech/transcribe');
    expect(init.headers).toEqual({ 'content-type': 'audio/mp4' });
    expect(track.stop).toHaveBeenCalled();
    expect(mic.emitted('heard')).toEqual([['hello drums']]);
    expect(mic.find('button').attributes('aria-label')).toBe('Dictate');
  });

  it('says so when the microphone is refused', async () => {
    fetchMock.mockResolvedValueOnce(reply({ available: true }));
    await useSpeech().check();
    navigator.mediaDevices.getUserMedia = vi.fn(async () => {
      throw new Error('NotAllowedError');
    });
    const mic = mount(MicButton);
    await mic.find('button').trigger('click');
    await flushPromises();
    expect(mic.find('[role="alert"]').text()).toBe('No access to the microphone.');
  });
});

describe('inserting dictated text', () => {
  it('appends with a space, or puts it at the cursor', () => {
    expect(insertDictated('', ' hello ')).toEqual({ value: 'hello', caret: 5 });
    expect(insertDictated('Fix it', 'now')).toEqual({ value: 'Fix it now', caret: 10 });
    expect(insertDictated('Fix it', 'the bug', 4, 6)).toEqual({ value: 'Fix the bug', caret: 11 });
    expect(insertDictated('ab', 'x', 1)).toEqual({ value: 'a x b', caret: 4 });
  });
});
