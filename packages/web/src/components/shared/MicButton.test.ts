import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { insertDictated } from '../../composables/dictation';
import { RECHECK_MS, useSpeech } from '../../stores/speech';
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

let track = { stop: vi.fn() };
let fetchMock: ReturnType<typeof vi.fn>;
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

beforeEach(() => {
  track = { stop: vi.fn() };
  setActivePinia(createPinia());
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('MediaRecorder', FakeRecorder);
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: vi.fn(async () => ({ getTracks: () => [track] })) } });
});
afterEach(() => {
  vi.useRealTimers();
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

/** A `getUserMedia` that waits until the test lets it answer, with a stream of its own each time. */
function pendingMicrophone() {
  const pending: { resolve: () => void; track: { stop: ReturnType<typeof vi.fn> } }[] = [];
  navigator.mediaDevices.getUserMedia = vi.fn(
    () =>
      new Promise<MediaStream>((resolve) => {
        const own = { stop: vi.fn() };
        pending.push({ track: own, resolve: () => resolve({ getTracks: () => [own] } as unknown as MediaStream) });
      }),
  );
  return pending;
}

const shownMic = async () => {
  fetchMock.mockResolvedValueOnce(reply({ available: true }));
  await useSpeech().check();
  return mount(MicButton);
};

describe('the mic button, when things overlap', () => {
  it('ignores a second tap while the microphone is being asked for', async () => {
    const pending = pendingMicrophone();
    const mic = await shownMic();
    await mic.find('button').trigger('click');
    await mic.find('button').trigger('click');
    expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledTimes(1);
    pending[0]!.resolve();
    await flushPromises();
    expect(mic.find('button').attributes('aria-label')).toBe('Stop dictating');
    fetchMock.mockResolvedValueOnce(reply({ text: 'once' }));
    await mic.find('button').trigger('click');
    await flushPromises();
    expect(pending[0]!.track.stop).toHaveBeenCalled();
    expect(mic.emitted('heard')).toEqual([['once']]);
  });

  it('turns the microphone off when it goes away while the microphone is being asked for', async () => {
    const pending = pendingMicrophone();
    const mic = await shownMic();
    await mic.find('button').trigger('click');
    mic.unmount();
    pending[0]!.resolve();
    await flushPromises();
    expect(pending[0]!.track.stop).toHaveBeenCalled();
  });

  it('turns the microphone off when it goes away while recording, without transcribing', async () => {
    const mic = await shownMic();
    await mic.find('button').trigger('click');
    await flushPromises();
    mic.unmount();
    await flushPromises();
    expect(track.stop).toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('releases the microphone and says so when the browser cannot record', async () => {
    vi.stubGlobal(
      'MediaRecorder',
      class {
        static isTypeSupported = () => false;
        constructor() {
          throw new Error('NotSupportedError');
        }
      },
    );
    const mic = await shownMic();
    await mic.find('button').trigger('click');
    await flushPromises();
    expect(track.stop).toHaveBeenCalled();
    expect(mic.find('[role="alert"]').text()).toBe('Recording is not supported here.');
    expect(mic.find('button').attributes('aria-label')).toBe('Dictate');
  });

  it('stops recording by itself after three minutes', async () => {
    vi.useFakeTimers();
    const mic = await shownMic();
    await mic.find('button').trigger('click');
    await flushPromises();
    fetchMock.mockResolvedValueOnce(reply({ text: 'a long one' }));
    vi.advanceTimersByTime(3 * 60_000);
    await flushPromises();
    expect(track.stop).toHaveBeenCalled();
    expect(mic.emitted('heard')).toEqual([['a long one']]);
  });

  it('says nothing was heard when Whisper heard nothing', async () => {
    const mic = await shownMic();
    await mic.find('button').trigger('click');
    await flushPromises();
    fetchMock.mockResolvedValueOnce(reply({ text: '' }));
    await mic.find('button').trigger('click');
    await flushPromises();
    expect(mic.emitted('heard')).toBeUndefined();
    expect(mic.find('[role="alert"]').text()).toBe('Nothing was heard.');
  });
});

describe('looking for Whisper again', () => {
  it('asks every minute while unavailable, and stops once it answers or nobody watches', async () => {
    vi.useFakeTimers();
    const speech = useSpeech();
    fetchMock.mockResolvedValue(reply({ available: false }));
    await speech.check();
    speech.watch(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(RECHECK_MS);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    fetchMock.mockResolvedValue(reply({ available: true }));
    await vi.advanceTimersByTimeAsync(RECHECK_MS);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(speech.available).toBe(true);
    await vi.advanceTimersByTimeAsync(5 * RECHECK_MS);
    expect(fetchMock).toHaveBeenCalledTimes(3);

    fetchMock.mockResolvedValue(reply({ available: false }));
    await speech.check();
    await vi.advanceTimersByTimeAsync(RECHECK_MS);
    expect(fetchMock).toHaveBeenCalledTimes(5);
    speech.watch(false);
    await vi.advanceTimersByTimeAsync(5 * RECHECK_MS);
    expect(fetchMock).toHaveBeenCalledTimes(5);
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
