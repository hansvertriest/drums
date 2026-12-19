/**
 * @mechanic voice-listener
 * @responsibility Turn the microphone into finished utterances as text, one transcription request per utterance, cut either by voice activity or by a held capture.
 * @hides The two ways an utterance is cut: `@ricky0123/vad-web` (Silero v5 in ONNX Runtime's WASM, its worklet, served from `/vad/`) with its speech thresholds for voice activity, and recording raw microphone audio between begin and end for a held capture, without loading the VAD model at all; plus what both share: the microphone with echo cancellation, opened once per session so a press records without delay and released only by the current VAD, a short tail recorded after letting go so the last syllable isn't clipped, dropping blips too short to be speech, WAV encoding, the call to `/api/speech/transcribe`, and delivering transcripts in the order they were spoken.
 * @interface A browser composable: `start(capture)` with capture `voice` or `held`, `stop`, `pause`/`resume` (voice capture), `begin`/`end` (held capture: end closes the utterance, a cancel flag drops it), `setCapture(capture)` to switch without releasing the microphone, and a `state`; calls `utterance(text)` per finished utterance, in order. Misfires, blips and empty transcripts are dropped.
 * @dependsOn speech
 * @rejected A separate push-to-talk recorder next to the VAD listener: it would open the microphone a second time and copy WAV encoding, blip dropping, transcription and ordering, which are the listener's real secret; only the cutting differs.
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
/** The pause that ends an utterance. */
export const REDEMPTION_MS = 900;
/** Audio kept from before speech was detected, so the first syllable isn't cut. */
const PRE_SPEECH_PAD_MS = 400;
/** Utterances shorter than this (padding included) are coughs and clicks: not sent to Whisper. */
export const MIN_UTTERANCE_MS = 500;
/** A held capture keeps recording this long after the user lets go, so the audio still in the pipeline isn't clipped. */
export const RELEASE_TAIL_MS = 200;

/** The part of `@ricky0123/vad-web`'s `MicVAD` this uses. */
export interface Vad {
  start(): Promise<void>;
  pause(): Promise<void>;
  destroy(): Promise<void>;
}

export interface VadCallbacks {
  onSpeechStart(): void;
  onSpeechRealStart(): void;
  onVADMisfire(): void;
  onSpeechEnd(audio: Float32Array): void;
}

/** The session's microphone, shared by both captures; each capturer gets its own handle. `release` lets it go only while that capturer is the current one. */
export interface Mic {
  open(): Promise<MediaStream>;
  release(): void;
}

export type VadFactory = (callbacks: VadCallbacks, tuning: VadTuning, mic: Mic) => Promise<Vad>;

/** Raw microphone audio between `begin` and `end`, as mono samples at `VAD_SAMPLE_RATE`. */
export interface Recorder {
  begin(): void;
  end(): Float32Array;
  destroy(): Promise<void>;
}

export type RecorderFactory = (mic: Mic) => Promise<Recorder>;

/** How an utterance is cut: by voice activity, or by the user holding the talk control. */
export type Capture = 'voice' | 'held';

const microphone = () =>
  navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });

/** `samples` at `from` Hz as `to` Hz, averaging the samples each output one covers. */
export function downsample(samples: Float32Array, from: number, to = VAD_SAMPLE_RATE): Float32Array {
  if (from <= to) return samples;
  const ratio = from / to;
  const out = new Float32Array(Math.floor(samples.length / ratio));
  for (let i = 0; i < out.length; i++) {
    const first = Math.floor(i * ratio);
    const last = Math.min(samples.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let j = first; j < last; j++) sum += samples[j]!;
    out[i] = sum / Math.max(1, last - first);
  }
  return out;
}

/** Samples a ScriptProcessor hands over at once: small, so little is lost when the user lets go. */
const RECORDER_FRAME = 1024;

/** The real held capture: the shared mic into a ScriptProcessor, kept only between `begin` and `end`. */
export const micRecorder: RecorderFactory = async (mic) => {
  // Made before the first await, within the user's tap, so iOS lets it run.
  const audioContext = new AudioContext();
  void audioContext.resume();
  try {
    const stream = await mic.open();
    const source = new MediaStreamAudioSourceNode(audioContext, { mediaStream: stream });
    const node = audioContext.createScriptProcessor(RECORDER_FRAME, 1, 1);
    let chunks: Float32Array[] | undefined;
    node.onaudioprocess = (event) => chunks?.push(new Float32Array(event.inputBuffer.getChannelData(0)));
    source.connect(node);
    // A ScriptProcessor runs only when connected; it writes nothing, so this is silent.
    node.connect(audioContext.destination);
    return {
      begin: () => void (chunks = []),
      end: () => {
        const taken = chunks ?? [];
        chunks = undefined;
        const all = new Float32Array(taken.reduce((total, chunk) => total + chunk.length, 0));
        let at = 0;
        for (const chunk of taken) {
          all.set(chunk, at);
          at += chunk.length;
        }
        return downsample(all, audioContext.sampleRate);
      },
      destroy: async () => {
        source.disconnect();
        node.disconnect();
        await audioContext.close();
      },
    };
  } catch (error) {
    void audioContext.close();
    throw error;
  }
};

/** The real VAD, loaded only when voice mode starts: ONNX Runtime is large. */
export const micVad: VadFactory = async (callbacks, tuning, mic) => {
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
      getStream: () => mic.open(),
      resumeStream: () => mic.open(),
      pauseStream: async () => mic.release(),
      redemptionMs: REDEMPTION_MS,
      preSpeechPadMs: PRE_SPEECH_PAD_MS,
      ...tuning,
      ...callbacks,
    });
    return {
      start: () => vad.start(),
      pause: () => vad.pause(),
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
  /** What one utterance said. */
  utterance(text: string): void;
  /** Something failed: no microphone, the model didn't load, or Whisper didn't answer. */
  error(message: string): void;
}

export interface VoiceListenerDeps {
  vad: VadFactory;
  recorder: RecorderFactory;
  microphone: () => Promise<MediaStream>;
  transcribe: (audio: Blob) => Promise<{ text: string }>;
}

/** `off`, `starting` (loading the model, asking for the mic), `listening` (the mic is open), `hearing` (speech now, or the capture is held), `transcribing` (waiting on Whisper). */
export type ListenerState = 'off' | 'starting' | 'listening' | 'hearing' | 'transcribing';

type Capturer = { capture: 'voice'; vad: Vad } | { capture: 'held'; recorder: Recorder };

const release = (made: Capturer) => (made.capture === 'voice' ? made.vad.destroy() : made.recorder.destroy()).catch(() => {});

export function useVoiceListener(events: VoiceListenerEvents, given: Partial<VoiceListenerDeps> = {}) {
  const deps: VoiceListenerDeps = { vad: micVad, recorder: micRecorder, microphone, transcribe: api.transcribe, ...given };
  const state = ref<ListenerState>('off');
  let capture: Capture = 'voice';
  let current: Capturer | undefined;
  let hearing = false;
  /** Whether the VAD is paused now, and whether it should be: a pause asked for during a slow start holds once it has started. */
  let paused = false;
  let pauseWanted = false;
  /** This session's transcriptions in flight; utterances come out in the order they were spoken. */
  let pending = 0;
  let queue: Promise<void> = Promise.resolve();
  /** Bumped by stop, so a late transcript or a slow start is dropped. */
  let session = 0;
  /** Bumped by every capture opened, so one a switch made obsolete is dropped. */
  let opened = 0;
  let stream: Promise<MediaStream> | undefined;
  /** A held capture let go of, still recording its tail: sent (or dropped) when the timer fires. */
  let tail: { timer: ReturnType<typeof setTimeout>; recorder: Recorder } | undefined;

  const closeMic = () => {
    const open = stream;
    stream = undefined;
    void open?.then(
      (media) => media.getTracks().forEach((track) => track.stop()),
      () => {},
    );
  };
  const openMic = () =>
    (stream ??= deps.microphone().catch((error: unknown) => {
      stream = undefined;
      throw error;
    }));
  /**
   * The capture opened as `made` in session `mine`: opened once per session and shared; only the current VAD's pause lets it go,
   * so a held capture keeps it ready and a VAD a switch made obsolete can't close the stream its successor uses.
   */
  const micFor = (mine: number, made: number): Mic => ({
    open: openMic,
    release: () => {
      if (mine === session && made === opened && capture === 'voice') closeMic();
    },
  });

  const settle = () => {
    if (state.value === 'off' || state.value === 'starting') return;
    state.value = hearing ? 'hearing' : pending > 0 || tail ? 'transcribing' : 'listening';
  };

  const transcribe = (audio: Float32Array, mine: number) => {
    if (audio.length < (MIN_UTTERANCE_MS / 1000) * VAD_SAMPLE_RATE) return;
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
    });
  };

  const callbacks = (mine: number): VadCallbacks => ({
    onSpeechStart: () => {},
    onSpeechRealStart: () => {
      if (mine !== session) return;
      hearing = true;
      settle();
    },
    onVADMisfire: () => {
      if (mine !== session) return;
      hearing = false;
      settle();
    },
    onSpeechEnd: (audio) => {
      if (mine !== session) return;
      hearing = false;
      transcribe(audio, mine);
      settle();
    },
  });

  /** Ends the tail now: what it recorded is sent, unless `drop`. */
  const finishTail = (drop = false) => {
    const ending = tail;
    if (!ending) return;
    tail = undefined;
    clearTimeout(ending.timer);
    const audio = ending.recorder.end();
    if (!drop) transcribe(audio, session);
    settle();
  };

  /** Opens the capture `capture` names, in place of the one there is; transcriptions in flight carry on. */
  const open = async () => {
    // What was said before a switch is still sent.
    finishTail();
    const mine = session;
    const made = ++opened;
    const stale = () => mine !== session || made !== opened;
    const mic = micFor(mine, made);
    state.value = 'starting';
    hearing = false;
    const old = current;
    current = undefined;
    if (old) void release(old);
    let next: Capturer;
    try {
      next =
        capture === 'voice'
          ? { capture: 'voice', vad: await deps.vad(callbacks(mine), LISTENING, mic) }
          : { capture: 'held', recorder: await deps.recorder(mic) };
      if (stale()) {
        void release(next);
        return;
      }
      if (next.capture === 'voice') await next.vad.start();
    } catch {
      if (stale()) return;
      state.value = 'off';
      closeMic();
      events.error('No access to the microphone, or voice detection did not load.');
      return;
    }
    if (stale()) {
      void release(next);
      return;
    }
    current = next;
    paused = false;
    if (next.capture === 'voice' && pauseWanted) {
      paused = true;
      await next.vad.pause();
    }
    state.value = 'listening';
    settle();
  };

  const start = async (how: Capture = 'voice') => {
    if (state.value !== 'off') return;
    session++;
    capture = how;
    await open();
  };

  const stop = () => {
    finishTail(true);
    session++;
    hearing = false;
    pauseWanted = false;
    pending = 0;
    queue = Promise.resolve();
    const old = current;
    current = undefined;
    if (old) void release(old);
    closeMic();
    state.value = 'off';
  };

  return {
    state,
    start,
    stop,
    /** Cut utterances the other way from now on, keeping the microphone and what is being transcribed. A held capture going on is dropped. */
    setCapture: async (how: Capture) => {
      if (how === capture) return;
      capture = how;
      if (state.value === 'off') return;
      await open();
    },
    /** Voice capture: stop hearing for a while (the mic is released); `resume` picks up again. */
    pause: async () => {
      pauseWanted = true;
      if (current?.capture !== 'voice' || paused) return;
      paused = true;
      hearing = false;
      settle();
      await current.vad.pause();
    },
    resume: async () => {
      pauseWanted = false;
      if (current?.capture !== 'voice' || !paused) return;
      paused = false;
      await current.vad.start();
    },
    /** Held capture: start recording an utterance; during the tail of the last one, that one goes on. */
    begin: () => {
      if (current?.capture !== 'held' || hearing) return;
      hearing = true;
      if (tail) {
        clearTimeout(tail.timer);
        tail = undefined;
      } else {
        current.recorder.begin();
      }
      settle();
    },
    /**
     * Held capture: the utterance is over. It records `RELEASE_TAIL_MS` more, then is sent, unless too short to be speech.
     * `cancel` drops it at once, or drops the tail going on.
     */
    end: (cancel = false) => {
      if (tail && !hearing) {
        if (cancel) finishTail(true);
        return;
      }
      if (current?.capture !== 'held' || !hearing) return;
      hearing = false;
      if (cancel) {
        current.recorder.end();
      } else {
        tail = { recorder: current.recorder, timer: setTimeout(() => finishTail(), RELEASE_TAIL_MS) };
      }
      settle();
    },
  };
}

export type VoiceListener = ReturnType<typeof useVoiceListener>;
