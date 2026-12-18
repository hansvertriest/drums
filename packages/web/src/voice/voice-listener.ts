/**
 * @mechanic voice-listener
 * @responsibility Turn the microphone into finished utterances as text, one transcription request per utterance.
 * @hides `@ricky0123/vad-web` (Silero v5 in ONNX Runtime's WASM, its worklet, served from `/vad/`), the microphone with echo cancellation, the speech thresholds and how they rise during playback, dropping blips too short to be speech, WAV encoding, and the call to `/api/speech/transcribe`.
 * @interface `start`/`stop`/`pause`/`resume`, `setPlayback(on)` and a `state`; calls `speechStart` once speech is real (for barge-in), then per utterance, in order, either `utterance(text)` or `dropped()` (a misfire, a blip, an empty or failed transcript).
 * @dependsOn speech
 * @rejected Dictation's loop that re-sends the whole recording every 2 s: a Whisper call every 2 s, no end of turn, no speech-start signal.
 */
import { ref } from 'vue';
import { api } from '../api/client';
import { encodeWav, VAD_SAMPLE_RATE } from './wav';

/** Where the build puts the VAD's worklet, model and ONNX Runtime WASM (see `vite.config.ts`). */
export const VAD_ASSET_PATH = '/vad/';

/** How the VAD decides what is speech. */
export interface VadTuning {
  positiveSpeechThreshold: number;
  negativeSpeechThreshold: number;
  /** Speech shorter than this is a misfire: no utterance, no speech start. */
  minSpeechMs: number;
}

/** Normal listening: a pause of `REDEMPTION_MS` ends the utterance. */
export const LISTENING: VadTuning = { positiveSpeechThreshold: 0.5, negativeSpeechThreshold: 0.35, minSpeechMs: 300 };
/** While the agent's voice plays: echo cancellation doesn't always catch it, so only clear, longer speech counts. */
export const DURING_PLAYBACK: VadTuning = { positiveSpeechThreshold: 0.8, negativeSpeechThreshold: 0.65, minSpeechMs: 500 };
/** The pause that ends an utterance. */
export const REDEMPTION_MS = 900;
/** Audio kept from before speech was detected, so the first syllable isn't cut. */
const PRE_SPEECH_PAD_MS = 400;
/** Utterances shorter than this (padding included) are coughs and clicks: not sent to Whisper. */
export const MIN_UTTERANCE_MS = 500;

/** The part of `@ricky0123/vad-web`'s `MicVAD` this uses. */
export interface Vad {
  start(): Promise<void>;
  pause(): Promise<void>;
  destroy(): Promise<void>;
  setOptions(update: Partial<VadTuning>): void;
}

export interface VadCallbacks {
  onSpeechStart(): void;
  onSpeechRealStart(): void;
  onVADMisfire(): void;
  onSpeechEnd(audio: Float32Array): void;
}

export type VadFactory = (callbacks: VadCallbacks, tuning: VadTuning) => Promise<Vad>;

const microphone = () =>
  navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });

/** The real VAD, loaded only when voice mode starts: ONNX Runtime is large. */
export const micVad: VadFactory = async (callbacks, tuning) => {
  // Made before the first await, within the user's tap, so iOS lets it run.
  const audioContext = new AudioContext();
  void audioContext.resume();
  const { MicVAD } = await import('@ricky0123/vad-web');
  try {
    const vad = await MicVAD.new({
      model: 'v5',
      baseAssetPath: VAD_ASSET_PATH,
      onnxWASMBasePath: VAD_ASSET_PATH,
      audioContext,
      startOnLoad: false,
      getStream: microphone,
      resumeStream: microphone,
      redemptionMs: REDEMPTION_MS,
      preSpeechPadMs: PRE_SPEECH_PAD_MS,
      ...tuning,
      ...callbacks,
    });
    return {
      start: () => vad.start(),
      pause: () => vad.pause(),
      setOptions: (update) => vad.setOptions(update),
      destroy: async () => {
        await vad.destroy();
        await audioContext.close();
      },
    };
  } catch (error) {
    void audioContext.close();
    throw error;
  }
};

export interface VoiceListenerEvents {
  /** Speech has gone on long enough to be real: the user is talking. */
  speechStart(): void;
  /** What one utterance said. */
  utterance(text: string): void;
  /** Speech that came to nothing: a misfire, a blip too short to send, or a transcript that is empty or failed. */
  dropped(): void;
  /** Something failed: no microphone, the model didn't load, or Whisper didn't answer. */
  error(message: string): void;
}

export interface VoiceListenerDeps {
  vad: VadFactory;
  transcribe: (audio: Blob) => Promise<{ text: string }>;
}

/** `off`, `starting` (loading the model, asking for the mic), `listening`, `hearing` (speech now), `transcribing` (waiting on Whisper). */
export type ListenerState = 'off' | 'starting' | 'listening' | 'hearing' | 'transcribing';

export function useVoiceListener(events: VoiceListenerEvents, deps: VoiceListenerDeps = { vad: micVad, transcribe: api.transcribe }) {
  const state = ref<ListenerState>('off');
  let vad: Vad | undefined;
  let hearing = false;
  /** Whether the VAD is paused now, and whether it should be: a pause asked for during a slow start holds once it has started. */
  let paused = false;
  let held = false;
  /** The agent's voice is playing: kept so a VAD that starts later gets the raised thresholds too. */
  let playback = false;
  /** This session's transcriptions in flight; utterances come out in the order they were spoken. */
  let pending = 0;
  let queue: Promise<void> = Promise.resolve();
  /** Bumped by stop, so a late transcript or a slow start is dropped. */
  let session = 0;

  const settle = () => {
    if (state.value === 'off' || state.value === 'starting') return;
    state.value = hearing ? 'hearing' : pending > 0 ? 'transcribing' : 'listening';
  };

  const transcribe = (audio: Float32Array, mine: number) => {
    pending++;
    const request = deps.transcribe(encodeWav(audio)).then(
      (response) => response.text.trim(),
      () => {
        if (mine === session) events.error('Whisper could not transcribe that.');
        return '';
      },
    );
    queue = queue.then(async () => {
      const text = await request;
      // One from before a stop was counted in a session that is gone: it mustn't count down this one.
      if (mine !== session) return;
      pending--;
      settle();
      if (text) events.utterance(text);
      else events.dropped();
    });
  };

  const callbacks = (mine: number): VadCallbacks => ({
    onSpeechStart: () => {},
    onSpeechRealStart: () => {
      if (mine !== session) return;
      hearing = true;
      settle();
      events.speechStart();
    },
    onVADMisfire: () => {
      if (mine !== session) return;
      hearing = false;
      settle();
      events.dropped();
    },
    onSpeechEnd: (audio) => {
      if (mine !== session) return;
      hearing = false;
      const long = audio.length >= (MIN_UTTERANCE_MS / 1000) * VAD_SAMPLE_RATE;
      if (long) transcribe(audio, mine);
      settle();
      if (!long) events.dropped();
    },
  });

  const start = async () => {
    if (state.value !== 'off') return;
    const mine = ++session;
    state.value = 'starting';
    let made: Vad;
    try {
      made = await deps.vad(callbacks(mine), playback ? DURING_PLAYBACK : LISTENING);
      if (mine !== session) {
        void made.destroy();
        return;
      }
      await made.start();
    } catch {
      if (mine !== session) return;
      state.value = 'off';
      events.error('No access to the microphone, or voice detection did not load.');
      return;
    }
    if (mine !== session) {
      void made.destroy();
      return;
    }
    vad = made;
    paused = false;
    if (held) {
      paused = true;
      await made.pause();
    }
    state.value = 'listening';
    settle();
  };

  const stop = () => {
    session++;
    hearing = false;
    held = false;
    pending = 0;
    queue = Promise.resolve();
    void vad?.destroy().catch(() => {});
    vad = undefined;
    state.value = 'off';
  };

  return {
    state,
    start,
    stop,
    /** Stop hearing for a while (the mic is released); `resume` picks up again. */
    pause: async () => {
      held = true;
      if (!vad || paused) return;
      paused = true;
      hearing = false;
      settle();
      await vad.pause();
    },
    resume: async () => {
      held = false;
      if (!vad || !paused) return;
      paused = false;
      await vad.start();
    },
    /** The agent's voice is playing, or stopped: only clear speech cuts in while it plays. */
    setPlayback: (on: boolean) => {
      playback = on;
      vad?.setOptions(on ? DURING_PLAYBACK : LISTENING);
    },
  };
}

export type VoiceListener = ReturnType<typeof useVoiceListener>;
