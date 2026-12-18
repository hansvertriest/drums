import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, ref } from 'vue';
import { insertDictated, PARTIAL_EVERY_MS, PIECE_MS, replaceDictated, useLiveDictation } from '../../composables/dictation';
import { RECHECK_MS, useSpeech } from '../../stores/speech';
import MicButton from './MicButton.vue';

/** A recorder that hands over a chunk every timeslice and one more when stopped, as browsers do. */
class FakeRecorder {
  static isTypeSupported = (type: string) => type === 'audio/mp4';
  static made: FakeRecorder[] = [];
  state = 'inactive';
  mimeType: string;
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  private every: ReturnType<typeof setInterval> | undefined;
  private handed = 0;
  constructor(_stream: unknown, options?: { mimeType?: string }) {
    this.mimeType = options?.mimeType ?? '';
    FakeRecorder.made.push(this);
  }
  /** The first chunk is the header, the others fragments, each a byte telling which. */
  private hand() {
    this.ondataavailable?.({ data: new Blob([new Uint8Array([this.handed++ === 0 ? 0xff : 1])], { type: this.mimeType }) });
  }
  start(timeslice?: number) {
    this.state = 'recording';
    if (timeslice) this.every = setInterval(() => this.hand(), timeslice);
  }
  stop() {
    clearInterval(this.every);
    this.state = 'inactive';
    this.hand();
    this.onstop?.();
  }
}

let track = { stop: vi.fn() };
let fetchMock: ReturnType<typeof vi.fn>;
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

beforeEach(() => {
  track = { stop: vi.fn() };
  FakeRecorder.made = [];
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
  Reflect.deleteProperty(document, 'visibilityState');
});

describe('the mic button', () => {
  it('is hidden when the server has no Whisper server that answers', async () => {
    fetchMock.mockResolvedValue(reply({ transcribe: false, speak: false }));
    await useSpeech().check();
    const mic = mount(MicButton);
    expect(fetchMock).toHaveBeenCalledWith('/api/speech', undefined);
    expect(mic.find('button').exists()).toBe(false);
  });

  it('is shown when Whisper is available', async () => {
    fetchMock.mockResolvedValue(reply({ transcribe: true, speak: true }));
    await useSpeech().check();
    const mic = mount(MicButton);
    expect(mic.find('button[aria-label="Dictate"]').exists()).toBe(true);
  });

  it('is hidden when the browser cannot record, without asking the server, and reading aloud is off too', async () => {
    Reflect.deleteProperty(navigator, 'mediaDevices');
    fetchMock.mockResolvedValue(reply({ transcribe: true, speak: true }));
    const speech = useSpeech();
    await speech.check();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(speech.transcribe).toBe(false);
    expect(speech.speak).toBe(false);
    expect(mount(MicButton).find('button').exists()).toBe(false);
  });

  it('records on a tap, sends the recording on the next, and hands over what Whisper heard', async () => {
    fetchMock.mockResolvedValueOnce(reply({ transcribe: true, speak: true }));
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
    fetchMock.mockResolvedValueOnce(reply({ transcribe: true, speak: true }));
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
  fetchMock.mockResolvedValueOnce(reply({ transcribe: true, speak: true }));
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
    fetchMock.mockImplementation(async () => reply({ text: 'a long one' }));
    await vi.advanceTimersByTimeAsync(3 * 60_000);
    await flushPromises();
    expect(track.stop).toHaveBeenCalled();
    expect(mic.emitted('heard')).toEqual([['a long one']]);
    expect(mic.find('button').attributes('aria-label')).toBe('Dictate');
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

describe('what speech offers', () => {
  it('reads transcribe and speak apart, and does not keep looking for a TTS server alone', async () => {
    vi.useFakeTimers();
    const speech = useSpeech();
    fetchMock.mockResolvedValue(reply({ transcribe: true, speak: false }));
    await speech.check();
    expect([speech.transcribe, speech.speak]).toEqual([true, false]);
    speech.watch(true);
    fetchMock.mockResolvedValue(reply({ transcribe: true, speak: true }));
    await vi.advanceTimersByTimeAsync(5 * RECHECK_MS);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // The normal checks (load, the window coming back) pick it up.
    await speech.check();
    expect([speech.transcribe, speech.speak]).toEqual([true, true]);
    speech.watch(false);
  });
});

describe('looking for Whisper again', () => {
  it('asks every minute while unavailable, and stops once it answers or nobody watches', async () => {
    vi.useFakeTimers();
    const speech = useSpeech();
    fetchMock.mockResolvedValue(reply({ transcribe: false, speak: false }));
    await speech.check();
    speech.watch(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(RECHECK_MS);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    fetchMock.mockResolvedValue(reply({ transcribe: true, speak: true }));
    await vi.advanceTimersByTimeAsync(RECHECK_MS);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(speech.transcribe).toBe(true);
    await vi.advanceTimersByTimeAsync(5 * RECHECK_MS);
    expect(fetchMock).toHaveBeenCalledTimes(3);

    fetchMock.mockResolvedValue(reply({ transcribe: false, speak: false }));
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

/** A textarea with the mic, wired as the composer does. */
const Box = defineComponent({
  setup() {
    const text = ref('');
    const field = ref<HTMLTextAreaElement>();
    const dictation = useLiveDictation(field, text);
    return () =>
      h('div', [
        h('textarea', { ref: field, value: text.value, class: { dictating: dictation.live.value }, onInput: (e: Event) => (text.value = (e.target as HTMLTextAreaElement).value) }),
        h(MicButton, { onPartial: dictation.partial, onPiece: dictation.piece, onHeard: dictation.heard }),
      ]);
  },
});

/** Whisper's answers, in order; a function answers from what was sent. */
type Answer = string | Error | ((audio: Blob) => Promise<string>);
const whisper = (answers: Answer[]) => {
  const sent: Blob[] = [];
  fetchMock.mockImplementation(async (_path: string, init: RequestInit) => {
    sent.push(init.body as Blob);
    const answer = answers.shift() ?? '';
    if (answer instanceof Error) return reply({ error: answer.message }, 502);
    return reply({ text: typeof answer === 'function' ? await answer(init.body as Blob) : answer });
  });
  return sent;
};

const dictating = async (initial = '') => {
  vi.useFakeTimers();
  fetchMock.mockResolvedValueOnce(reply({ transcribe: true, speak: true }));
  await useSpeech().check();
  const box = mount(Box, { attachTo: document.body });
  const area = box.find('textarea');
  await area.setValue(initial);
  await box.find('button').trigger('click');
  await flushPromises();
  return { box, area: () => (area.element as HTMLTextAreaElement).value, mic: () => box.find('button') };
};

describe('live dictation', () => {
  it('sends the recording so far about every 2 s and shows it live in the box, without focusing it', async () => {
    const sent = whisper(['hello', 'hello there']);
    const { box, area } = await dictating();
    await vi.advanceTimersByTimeAsync(PARTIAL_EVERY_MS);
    expect(sent).toHaveLength(1);
    expect(area()).toBe('hello');
    expect(box.find('textarea').classes()).toContain('dictating');
    await vi.advanceTimersByTimeAsync(PARTIAL_EVERY_MS);
    expect(sent).toHaveLength(2);
    expect(area()).toBe('hello there');
    expect(document.activeElement).not.toBe(box.find('textarea').element);
    box.unmount();
  });

  it('sends the whole recording from its first chunk, as one file of the recorded type', async () => {
    const sent = whisper(['a', 'b']);
    const { box } = await dictating();
    await vi.advanceTimersByTimeAsync(2 * PARTIAL_EVERY_MS);
    expect(sent[0]!.type).toBe('audio/mp4');
    const first = [...new Uint8Array(await sent[0]!.arrayBuffer())];
    const second = [...new Uint8Array(await sent[1]!.arrayBuffer())];
    expect(first[0]).toBe(0xff);
    expect(second.slice(0, first.length)).toEqual(first);
    expect(second.length).toBe(first.length + 2);
    box.unmount();
  });

  it('keeps the text around where the dictation goes', async () => {
    whisper(['one', 'one two']);
    const { box, area } = await dictating('Fix this');
    const el = box.find('textarea').element as HTMLTextAreaElement;
    el.focus();
    el.setSelectionRange(3, 3);
    await vi.advanceTimersByTimeAsync(PARTIAL_EVERY_MS);
    expect(area()).toBe('Fix one this');
    await vi.advanceTimersByTimeAsync(PARTIAL_EVERY_MS);
    expect(area()).toBe('Fix one two this');
    box.unmount();
  });

  it('ignores a partial that answers after the dictation stopped', async () => {
    let answerLate!: (text: string) => void;
    whisper([() => new Promise<string>((resolve) => (answerLate = resolve)), 'the final']);
    const { box, area, mic } = await dictating();
    await vi.advanceTimersByTimeAsync(PARTIAL_EVERY_MS);
    await mic().trigger('click');
    await flushPromises();
    expect(area()).toBe('the final');
    answerLate('stale words');
    await flushPromises();
    expect(area()).toBe('the final');
    box.unmount();
  });

  it('ignores a partial that answers after a newer piece started', async () => {
    const late: ((text: string) => void)[] = [];
    const sent = whisper(Array.from({ length: 12 }, (_, i) => (i === 11 ? () => new Promise<string>((resolve) => late.push(resolve)) : `p${i}`)));
    const { box, area } = await dictating();
    // Partials at 2, 4, … 22 s; the one at 24 s hangs; at 26 s the piece is past 25 s.
    await vi.advanceTimersByTimeAsync(12 * PARTIAL_EVERY_MS);
    expect(sent).toHaveLength(12);
    fetchMock.mockImplementation(async () => reply({ text: 'first piece' }));
    await vi.advanceTimersByTimeAsync(PARTIAL_EVERY_MS);
    expect(area()).toBe('first piece');
    late[0]!('stale words');
    await flushPromises();
    expect(area()).toBe('first piece');
    box.unmount();
  });

  it('starts a new piece with a new recorder after 25 s, and puts it after the last', async () => {
    whisper([]);
    fetchMock.mockImplementation(async () => reply({ text: 'piece one' }));
    const { box, area, mic } = await dictating('Note:');
    await vi.advanceTimersByTimeAsync(PIECE_MS);
    expect(FakeRecorder.made).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(PARTIAL_EVERY_MS);
    expect(FakeRecorder.made).toHaveLength(2);
    expect(FakeRecorder.made[0]!.state).toBe('inactive');
    expect(FakeRecorder.made[1]!.state).toBe('recording');
    expect(area()).toBe('Note: piece one');
    expect(box.find('textarea').classes()).not.toContain('dictating');
    fetchMock.mockImplementation(async () => reply({ text: 'piece two' }));
    await vi.advanceTimersByTimeAsync(PARTIAL_EVERY_MS);
    expect(area()).toBe('Note: piece one piece two');
    // The new piece starts with a header of its own.
    const last = fetchMock.mock.calls.at(-1)![1] as RequestInit;
    expect(new Uint8Array(await (last.body as Blob).arrayBuffer())[0]).toBe(0xff);
    fetchMock.mockImplementation(async () => reply({ text: 'piece two, done' }));
    await mic().trigger('click');
    await flushPromises();
    expect(area()).toBe('Note: piece one piece two, done');
    box.unmount();
  });

  it('replaces the partial with the final text on stop, showing Transcribing meanwhile', async () => {
    let answerFinal!: (text: string) => void;
    whisper(['almost', () => new Promise<string>((resolve) => (answerFinal = resolve))]);
    const { box, area, mic } = await dictating('Hi');
    await vi.advanceTimersByTimeAsync(PARTIAL_EVERY_MS);
    expect(area()).toBe('Hi almost');
    await mic().trigger('click');
    await flushPromises();
    expect(box.find('.mic-note').text()).toBe('Transcribing…');
    answerFinal('almost there');
    await flushPromises();
    expect(area()).toBe('Hi almost there');
    expect(box.find('textarea').classes()).not.toContain('dictating');
    expect(mic().attributes('aria-label')).toBe('Dictate');
    box.unmount();
  });

  it('sends no partials while the tab is hidden', async () => {
    const sent = whisper(['seen']);
    const { box, area } = await dictating();
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    await vi.advanceTimersByTimeAsync(3 * PARTIAL_EVERY_MS);
    expect(sent).toHaveLength(0);
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    await vi.advanceTimersByTimeAsync(PARTIAL_EVERY_MS);
    expect(sent).toHaveLength(1);
    expect(area()).toBe('seen');
    box.unmount();
  });

  it('keeps recording when a partial fails, and shows no error', async () => {
    whisper([new Error('busy'), 'back again', 'back again, done']);
    const { box, area, mic } = await dictating();
    await vi.advanceTimersByTimeAsync(PARTIAL_EVERY_MS);
    expect(mic().attributes('aria-label')).toBe('Stop dictating');
    expect(box.find('[role="alert"]').exists()).toBe(false);
    await vi.advanceTimersByTimeAsync(PARTIAL_EVERY_MS);
    expect(area()).toBe('back again');
    await mic().trigger('click');
    await flushPromises();
    expect(area()).toBe('back again, done');
    box.unmount();
  });

  it('keeps the partial and says so when the final transcription fails', async () => {
    whisper(['what I said', new Error('down')]);
    const { box, area, mic } = await dictating();
    await vi.advanceTimersByTimeAsync(PARTIAL_EVERY_MS);
    await mic().trigger('click');
    await flushPromises();
    expect(area()).toBe('what I said');
    expect(box.find('[role="alert"]').text()).toBe('Whisper could not transcribe that.');
    box.unmount();
  });
});

describe('replacing dictated text', () => {
  it('replaces a range, and takes it out for empty text', () => {
    expect(replaceDictated('a old b', 'new', 1, 6)).toEqual({ value: 'a new b', caret: 6 });
    expect(replaceDictated('a old b', '', 1, 5)).toEqual({ value: 'a b', caret: 1 });
  });
});
