import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { downsample, LISTENING, RELEASE_TAIL_MS, useVoiceListener, type Mic, type Recorder, type Vad, type VadCallbacks, type VadTuning } from './voice-listener';

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
/** Half a second of audio at 16 kHz, and a blip of a tenth. */
const speech = new Float32Array(8_000);
const blip = new Float32Array(1_600);

function setup(transcribe: (audio: Blob) => Promise<{ text: string }> = async () => ({ text: 'hello' })) {
  let callbacks!: VadCallbacks;
  const tunings: Array<Partial<VadTuning>> = [];
  const vad: Vad = { start: vi.fn(async () => {}), pause: vi.fn(async () => {}), destroy: vi.fn(async () => {}) };
  /** What the held recorder will hand over at the next `end`. */
  let recorded: Float32Array = speech;
  const recorder: Recorder = { begin: vi.fn(), end: vi.fn(() => recorded), destroy: vi.fn(async () => {}) };
  const track = { stop: vi.fn() };
  const microphone = vi.fn(async () => ({ getTracks: () => [track] }) as unknown as MediaStream);
  const mics: Mic[] = [];
  const vadFactory = vi.fn(async (made: VadCallbacks, tuning: VadTuning, mic: Mic) => {
    callbacks = made;
    tunings.push(tuning);
    mics.push(mic);
    return vad;
  });
  const recorderFactory = vi.fn(async (mic: Mic) => {
    mics.push(mic);
    await mic.open();
    return recorder;
  });
  const events = { utterance: vi.fn(), error: vi.fn() };
  const sent: Blob[] = [];
  const listener = useVoiceListener(events, {
    vad: vadFactory,
    recorder: recorderFactory,
    microphone,
    transcribe: (audio) => {
      sent.push(audio);
      return transcribe(audio);
    },
  });
  return {
    listener,
    vad,
    vadFactory,
    recorder,
    recorderFactory,
    microphone,
    track,
    mics,
    events,
    sent,
    tunings,
    vadEvents: () => callbacks,
    record: (audio: Float32Array) => void (recorded = audio),
  };
}

describe('the voice listener', () => {
  it('sends one WAV per utterance and emits its text', async () => {
    const { listener, events, sent, vadEvents } = setup();
    await listener.start();
    expect(listener.state.value).toBe('listening');
    vadEvents().onSpeechRealStart();
    expect(listener.state.value).toBe('hearing');
    vadEvents().onSpeechEnd(speech);
    expect(listener.state.value).toBe('transcribing');
    await flush();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.type).toBe('audio/wav');
    expect(events.utterance).toHaveBeenCalledWith('hello');
    expect(listener.state.value).toBe('listening');
  });

  it('drops blips and empty transcripts', async () => {
    const { listener, events, sent, vadEvents } = setup(async () => ({ text: '  ' }));
    await listener.start();
    vadEvents().onSpeechEnd(blip);
    expect(sent).toHaveLength(0);
    vadEvents().onSpeechEnd(speech);
    await flush();
    expect(sent).toHaveLength(1);
    expect(events.utterance).not.toHaveBeenCalled();
  });

  it('goes back to listening after a misfire, and reports a failed transcript', async () => {
    const { listener, events, vadEvents } = setup(async () => Promise.reject(new Error('down')));
    await listener.start();
    vadEvents().onVADMisfire();
    expect(listener.state.value).toBe('listening');
    vadEvents().onSpeechEnd(speech);
    await flush();
    expect(events.utterance).not.toHaveBeenCalled();
    expect(events.error).toHaveBeenCalledOnce();
  });

  it('keeps utterances in the order they were spoken', async () => {
    const answers = [
      { text: 'first', delay: 20 },
      { text: 'second', delay: 0 },
    ];
    const { listener, events, vadEvents } = setup(() => {
      const { text, delay } = answers.shift()!;
      return new Promise((resolve) => setTimeout(() => resolve({ text }), delay));
    });
    await listener.start();
    vadEvents().onSpeechEnd(speech);
    vadEvents().onSpeechEnd(speech);
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(events.utterance.mock.calls.map(([text]) => text)).toEqual(['first', 'second']);
  });

  it('starts the VAD with the listening thresholds', async () => {
    const { listener, tunings } = setup();
    await listener.start();
    expect(tunings).toEqual([LISTENING]);
  });

  it('drops what Whisper says after a stop, and releases the VAD', async () => {
    let answer!: (value: { text: string }) => void;
    const { listener, vad, events, vadEvents } = setup(() => new Promise((resolve) => (answer = resolve)));
    await listener.start();
    vadEvents().onSpeechEnd(speech);
    listener.stop();
    answer({ text: 'late' });
    await flush();
    expect(events.utterance).not.toHaveBeenCalled();
    expect(vad.destroy).toHaveBeenCalled();
    expect(listener.state.value).toBe('off');
  });

  it('reports a microphone it could not get', async () => {
    const events = { utterance: vi.fn(), error: vi.fn() };
    const listener = useVoiceListener(events, { vad: async () => Promise.reject(new Error('denied')), transcribe: async () => ({ text: '' }) });
    await listener.start();
    expect(listener.state.value).toBe('off');
    expect(events.error).toHaveBeenCalled();
  });

  it('counts only its own transcriptions after End and a restart', async () => {
    let answer!: (value: { text: string }) => void;
    const { listener, events, vadEvents } = setup(() => new Promise((resolve) => (answer = resolve)));
    await listener.start();
    vadEvents().onSpeechEnd(speech);
    const old = answer;
    expect(listener.state.value).toBe('transcribing');
    listener.stop();
    await listener.start();
    expect(listener.state.value).toBe('listening');
    vadEvents().onSpeechEnd(speech);
    expect(listener.state.value).toBe('transcribing');
    // The old session's transcript arrives: dropped, and Whisper is still working on the new one.
    old({ text: 'from before' });
    await flush();
    vadEvents().onSpeechRealStart();
    vadEvents().onVADMisfire();
    expect(listener.state.value).toBe('transcribing');
    answer({ text: 'now' });
    await flush();
    expect(listener.state.value).toBe('listening');
    expect(events.utterance.mock.calls).toEqual([['now']]);
  });

  it('keeps the microphone when a VAD a switch made obsolete lets go of it', async () => {
    const t = setup();
    let started!: () => void;
    vi.mocked(t.vad.start).mockImplementationOnce(() => new Promise<void>((resolve) => (started = resolve)));
    // Hands-free: the first VAD is still starting, waiting on the permission prompt.
    const first = t.listener.start('voice');
    await flush();
    void t.mics[0]!.open();
    // Push to talk and back to hands-free meanwhile.
    await t.listener.setCapture('held');
    await t.listener.setCapture('voice');
    expect(t.mics).toHaveLength(3);
    // The first VAD starts at last, is stale, and its destroy lets go of the mic.
    started();
    await first;
    t.mics[0]!.release();
    await flush();
    expect(t.track.stop).not.toHaveBeenCalled();
    expect(t.listener.state.value).toBe('listening');
    // The current VAD's pause still lets it go.
    t.mics[2]!.release();
    await flush();
    expect(t.track.stop).toHaveBeenCalledOnce();
  });

  it('holds a pause asked for while it starts, and resumes', async () => {
    const { listener, vad } = setup();
    const starting = listener.start();
    void listener.pause();
    await starting;
    expect(vad.pause).toHaveBeenCalledOnce();
    await listener.resume();
    expect(vad.start).toHaveBeenCalledTimes(2);
  });
});

describe('the held capture', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  /** Lets the tail after a release run out, and what is waiting on it settle. */
  const tailOut = () => vi.advanceTimersByTimeAsync(RELEASE_TAIL_MS);

  it('records between begin and end without loading the VAD, and sends one WAV', async () => {
    const t = setup();
    await t.listener.start('held');
    expect(t.vadFactory).not.toHaveBeenCalled();
    expect(t.listener.state.value).toBe('listening');
    t.listener.begin();
    expect(t.recorder.begin).toHaveBeenCalledOnce();
    expect(t.listener.state.value).toBe('hearing');
    t.listener.end();
    expect(t.listener.state.value).toBe('transcribing');
    await tailOut();
    expect(t.sent).toHaveLength(1);
    expect(t.events.utterance).toHaveBeenCalledWith('hello');
    expect(t.listener.state.value).toBe('listening');
  });

  it('drops a blip, and a cancelled hold', async () => {
    const t = setup();
    await t.listener.start('held');
    t.record(blip);
    t.listener.begin();
    t.listener.end();
    await tailOut();
    expect(t.listener.state.value).toBe('listening');
    t.record(speech);
    t.listener.begin();
    t.listener.end(true);
    expect(t.listener.state.value).toBe('listening');
    await tailOut();
    expect(t.sent).toHaveLength(0);
  });

  it('ignores begin and end outside a held capture, and an end without a begin', async () => {
    const t = setup();
    await t.listener.start('voice');
    t.listener.begin();
    t.listener.end();
    expect(t.recorder.begin).not.toHaveBeenCalled();
    await t.listener.setCapture('held');
    t.listener.end();
    expect(t.recorder.end).not.toHaveBeenCalled();
  });

  it('keeps earlier utterances first when the user talks again while one is transcribed', async () => {
    const answers = [
      { text: 'first', delay: 20 },
      { text: 'second', delay: 0 },
    ];
    const t = setup(() => {
      const { text, delay } = answers.shift()!;
      return new Promise((resolve) => setTimeout(() => resolve({ text }), delay));
    });
    await t.listener.start('held');
    t.listener.begin();
    t.listener.end();
    await tailOut();
    t.listener.begin();
    expect(t.listener.state.value).toBe('hearing');
    t.listener.end();
    await vi.advanceTimersByTimeAsync(40 + RELEASE_TAIL_MS);
    expect(t.events.utterance.mock.calls.map(([text]) => text)).toEqual(['first', 'second']);
  });

  it('switches capture mid-session on the same microphone, keeping what is being transcribed', async () => {
    let answer!: (value: { text: string }) => void;
    const t = setup(() => new Promise((resolve) => (answer = resolve)));
    await t.listener.start('held');
    t.listener.begin();
    t.listener.end();
    await t.listener.setCapture('voice');
    expect(t.recorder.destroy).toHaveBeenCalledOnce();
    expect(t.vadFactory).toHaveBeenCalledOnce();
    expect(t.listener.state.value).toBe('transcribing');
    // The VAD takes the session's microphone: already open, so not asked for again.
    await t.mics[1]!.open();
    expect(t.microphone).toHaveBeenCalledOnce();
    answer({ text: 'kept' });
    await vi.advanceTimersByTimeAsync(0);
    expect(t.events.utterance).toHaveBeenCalledWith('kept');
    expect(t.listener.state.value).toBe('listening');
  });

  it('keeps the microphone when the VAD lets go of it while switching to held', async () => {
    const t = setup();
    await t.listener.start('voice');
    await t.mics[0]!.open();
    await t.listener.setCapture('held');
    // What the VAD's destroy does to its stream.
    t.mics[0]!.release();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.track.stop).not.toHaveBeenCalled();
    expect(t.microphone).toHaveBeenCalledOnce();
    t.listener.stop();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.track.stop).toHaveBeenCalledOnce();
    expect(t.recorder.destroy).toHaveBeenCalledOnce();
  });

  it('keeps recording a short tail after the release before sending', async () => {
    const t = setup();
    await t.listener.start('held');
    t.listener.begin();
    t.listener.end();
    expect(t.recorder.end).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(RELEASE_TAIL_MS - 1);
    expect(t.recorder.end).not.toHaveBeenCalled();
    expect(t.sent).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(t.recorder.end).toHaveBeenCalledOnce();
    expect(t.sent).toHaveLength(1);
    expect(t.events.utterance).toHaveBeenCalledWith('hello');
  });

  it('goes on with the same utterance when pressed again during the tail', async () => {
    const t = setup();
    await t.listener.start('held');
    t.listener.begin();
    t.listener.end();
    await vi.advanceTimersByTimeAsync(RELEASE_TAIL_MS / 2);
    t.listener.begin();
    expect(t.listener.state.value).toBe('hearing');
    await tailOut();
    expect(t.recorder.end).not.toHaveBeenCalled();
    t.listener.end();
    await tailOut();
    expect(t.recorder.begin).toHaveBeenCalledOnce();
    expect(t.recorder.end).toHaveBeenCalledOnce();
    expect(t.sent).toHaveLength(1);
  });

  it('drops the tail on a cancel or a stop, and starts the next press cleanly', async () => {
    const t = setup();
    await t.listener.start('held');
    t.listener.begin();
    t.listener.end();
    t.listener.end(true);
    expect(t.recorder.end).toHaveBeenCalledOnce();
    expect(t.listener.state.value).toBe('listening');
    t.listener.begin();
    expect(t.recorder.begin).toHaveBeenCalledTimes(2);
    t.listener.end();
    t.listener.stop();
    await tailOut();
    expect(t.recorder.end).toHaveBeenCalledTimes(2);
    expect(t.sent).toHaveLength(0);
  });

  it('sends the tail at once when the capture switches during it', async () => {
    const t = setup();
    await t.listener.start('held');
    t.listener.begin();
    t.listener.end();
    await t.listener.setCapture('voice');
    expect(t.recorder.end).toHaveBeenCalledOnce();
    expect(t.recorder.destroy).toHaveBeenCalledOnce();
    expect(t.sent).toHaveLength(1);
  });

  it('applies a pause asked for in held capture once it switches to voice', async () => {
    const t = setup();
    await t.listener.start('held');
    await t.listener.pause();
    await t.listener.setCapture('voice');
    expect(t.vad.pause).toHaveBeenCalledOnce();
  });

  it('downsamples to 16 kHz', () => {
    const [first, second, ...rest] = downsample(new Float32Array([0, 1, 1, 0.5, 0.5, 0.5]), 48_000);
    expect(first).toBeCloseTo(2 / 3);
    expect(second).toBeCloseTo(0.5);
    expect(rest).toEqual([]);
    const same = new Float32Array(4);
    expect(downsample(same, 16_000)).toBe(same);
  });
});
