import { describe, expect, it, vi } from 'vitest';
import { DURING_PLAYBACK, LISTENING, useVoiceListener, type Vad, type VadCallbacks, type VadTuning } from './voice-listener';

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
/** Half a second of audio at 16 kHz, and a blip of a tenth. */
const speech = new Float32Array(8_000);
const blip = new Float32Array(1_600);

function setup(transcribe: (audio: Blob) => Promise<{ text: string }> = async () => ({ text: 'hello' })) {
  let callbacks!: VadCallbacks;
  const tunings: Array<Partial<VadTuning>> = [];
  const vad: Vad = { start: vi.fn(async () => {}), pause: vi.fn(async () => {}), destroy: vi.fn(async () => {}), setOptions: (update) => void tunings.push(update) };
  const events = { speechStart: vi.fn(), utterance: vi.fn(), dropped: vi.fn(), error: vi.fn() };
  const sent: Blob[] = [];
  const listener = useVoiceListener(events, {
    vad: async (made, tuning) => {
      callbacks = made;
      tunings.push(tuning);
      return vad;
    },
    transcribe: (audio) => {
      sent.push(audio);
      return transcribe(audio);
    },
  });
  return { listener, vad, events, sent, tunings, vadEvents: () => callbacks };
}

describe('the voice listener', () => {
  it('sends one WAV per utterance and emits its text', async () => {
    const { listener, events, sent, vadEvents } = setup();
    await listener.start();
    expect(listener.state.value).toBe('listening');
    vadEvents().onSpeechRealStart();
    expect(events.speechStart).toHaveBeenCalledOnce();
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
    // Each is reported as dropped, so a held reply can go on.
    expect(events.dropped).toHaveBeenCalledTimes(2);
  });

  it('reports a misfire and a failed transcript as dropped', async () => {
    const { listener, events, vadEvents } = setup(async () => Promise.reject(new Error('down')));
    await listener.start();
    vadEvents().onVADMisfire();
    expect(events.dropped).toHaveBeenCalledOnce();
    expect(listener.state.value).toBe('listening');
    vadEvents().onSpeechEnd(speech);
    await flush();
    expect(events.dropped).toHaveBeenCalledTimes(2);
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

  it('raises the speech threshold while playback is on, also for a VAD that starts later', async () => {
    const { listener, tunings } = setup();
    listener.setPlayback(true);
    await listener.start();
    expect(tunings[0]).toEqual(DURING_PLAYBACK);
    listener.setPlayback(false);
    expect(tunings.at(-1)).toEqual(LISTENING);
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
    const events = { speechStart: vi.fn(), utterance: vi.fn(), dropped: vi.fn(), error: vi.fn() };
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
