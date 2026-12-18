import { describe, expect, it, vi } from 'vitest';
import { LISTENING, useVoiceListener, type Vad, type VadCallbacks, type VadTuning } from './voice-listener';

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
/** Half a second of audio at 16 kHz, and a blip of a tenth. */
const speech = new Float32Array(8_000);
const blip = new Float32Array(1_600);

function setup(transcribe: (audio: Blob) => Promise<{ text: string }> = async () => ({ text: 'hello' })) {
  let callbacks!: VadCallbacks;
  const tunings: Array<Partial<VadTuning>> = [];
  const vad: Vad = { start: vi.fn(async () => {}), pause: vi.fn(async () => {}), destroy: vi.fn(async () => {}) };
  const events = { utterance: vi.fn(), error: vi.fn() };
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
