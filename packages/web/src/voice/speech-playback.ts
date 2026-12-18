/**
 * @mechanic speech-playback
 * @responsibility Play a queue of sentences aloud with the best available voice, and stop instantly when asked.
 * @hides A watchdog on the browser's voice, whose end event can go missing, the engine choice (the server's `/api/speech/speak` when it is on offer, else the browser's `speechSynthesis`, falling back sentence by sentence when the server fails), prefetching the next sentence's audio, unlocking audio within the user's tap, and cancelling all of it on stop.
 * @interface `enqueue(sentences)`, `stop()`, `unlock()`, a `playing` flag (a queue is being read), an `audible` flag (that reading has made sound) and an `onDrained` callback.
 * @dependsOn speech
 * @rejected Calling `speechSynthesis` or the speak route wherever text is read: fallback and cancelling would be copied into each place, and barge-in could not stop everything with one call.
 * @invariant only this module makes sound (rule r1)
 */
import { ref } from 'vue';
import { api } from '../api/client';
import { encodeWav } from './wav';

/** The sound-making parts, apart so tests can stand in for them. */
export interface PlaybackEngines {
  /** The server's voice for `text`. Rejects if it can't. */
  fetchAudio(text: string, signal: AbortSignal): Promise<Blob>;
  /** Plays audio to its end; resolves early when `signal` aborts. Rejects if it can't be played. */
  playAudio(audio: Blob, signal: AbortSignal): Promise<void>;
  /** Says `text` with the browser's own voice; resolves when done, or at once if there is none. */
  say(text: string, signal: AbortSignal): Promise<void>;
  /** Within a user's tap: lets audio play later without one (iOS and Safari need this). */
  unlock(): void;
}

/** How long the browser's voice may take to say `text` before it counts as stuck: generous for slow voices, and capped. */
export function sayWatchdogMs(text: string): number {
  return Math.min(5_000 + text.length * 150, 60_000);
}

/** The browser's: one `<audio>` element, reused so the unlock carries over, and `speechSynthesis`. */
export function browserEngines(): PlaybackEngines {
  let element: HTMLAudioElement | undefined;
  const audio = () => (element ??= new Audio());
  const synthesis = () => (typeof speechSynthesis === 'undefined' ? undefined : speechSynthesis);

  return {
    fetchAudio: (text, signal) => api.speak(text, signal),
    playAudio: (blob, signal) =>
      new Promise<void>((resolve, reject) => {
        const player = audio();
        const url = URL.createObjectURL(blob);
        const done = (error?: unknown) => {
          player.onended = player.onerror = null;
          signal.removeEventListener('abort', aborted);
          URL.revokeObjectURL(url);
          if (error) reject(error instanceof Error ? error : new Error('The audio could not be played.'));
          else resolve();
        };
        const aborted = () => {
          player.pause();
          done();
        };
        if (signal.aborted) return resolve();
        signal.addEventListener('abort', aborted);
        player.onended = () => done();
        player.onerror = () => done(new Error('The audio could not be played.'));
        player.src = url;
        player.play().catch(done);
      }),
    say: (text, signal) =>
      new Promise<void>((resolve) => {
        const synth = synthesis();
        if (!synth || signal.aborted) return resolve();
        const utterance = new SpeechSynthesisUtterance(text);
        const done = () => {
          clearTimeout(watchdog);
          utterance.onend = utterance.onerror = null;
          signal.removeEventListener('abort', aborted);
          resolve();
        };
        const aborted = () => {
          synth.cancel();
          done();
        };
        // Chrome sometimes never fires `onend` (long text, a hidden tab): the queue must not hang on it.
        const watchdog = setTimeout(aborted, sayWatchdogMs(text));
        signal.addEventListener('abort', aborted);
        utterance.onend = done;
        utterance.onerror = done;
        synth.speak(utterance);
      }),
    unlock: () => {
      const player = audio();
      const url = URL.createObjectURL(encodeWav(new Float32Array(160)));
      player.src = url;
      void player
        .play()
        .catch(() => {})
        .finally(() => URL.revokeObjectURL(url));
      const synth = synthesis();
      if (synth) {
        synth.cancel();
        synth.speak(new SpeechSynthesisUtterance(''));
      }
    },
  };
}

export interface SpeechPlaybackDeps {
  /** Whether the server's voice is on offer now (`useSpeech().speak`). */
  serverVoice: () => boolean;
  engines: PlaybackEngines;
}

interface Queued {
  text: string;
  /** The server's audio, fetched ahead; undefined when there is none and the browser speaks it. */
  audio?: Promise<Blob | undefined>;
}

export function useSpeechPlayback(deps: SpeechPlaybackDeps) {
  /** A queue is being read: from the first sentence's fetch to the end of the last, or a stop. */
  const playing = ref(false);
  /** Sound has come out of this reading: on from its first sentence's start until it is drained or stopped. */
  const audible = ref(false);
  let queue: Queued[] = [];
  let controller = new AbortController();
  let drained: () => void = () => {};

  /** Starts fetching a sentence's audio if the server voice is on and it isn't fetching yet. */
  const fetchAhead = (item: Queued | undefined, signal: AbortSignal) => {
    if (!item || item.audio || !deps.serverVoice()) return;
    item.audio = deps.engines.fetchAudio(item.text, signal).catch(() => undefined);
  };

  const play = async (item: Queued, signal: AbortSignal) => {
    const audio = await item.audio;
    if (signal.aborted) return;
    if (audio) {
      audible.value = true;
      try {
        await deps.engines.playAudio(audio, signal);
        return;
      } catch {
        if (signal.aborted) return;
      }
    }
    // No server voice, or it failed on this sentence: the browser says it.
    audible.value = true;
    await deps.engines.say(item.text, signal);
  };

  const run = async (signal: AbortSignal) => {
    playing.value = true;
    while (queue.length > 0 && !signal.aborted) {
      const item = queue.shift()!;
      fetchAhead(item, signal);
      fetchAhead(queue[0], signal);
      await play(item, signal);
    }
    if (signal.aborted) return;
    playing.value = false;
    audible.value = false;
    drained();
  };

  return {
    playing,
    audible,
    /** Adds sentences to say after what is queued; starts playing if nothing is. */
    enqueue(sentences: string[]) {
      const fresh = sentences.map((text) => text.trim()).filter(Boolean);
      if (fresh.length === 0) return;
      queue.push(...fresh.map((text) => ({ text })));
      if (playing.value) {
        fetchAhead(queue[0], controller.signal);
      } else {
        void run(controller.signal);
      }
    },
    /** Silence now: what plays stops, what is queued or fetching is dropped. */
    stop() {
      controller.abort();
      controller = new AbortController();
      queue = [];
      playing.value = false;
      audible.value = false;
    },
    unlock: () => deps.engines.unlock(),
    /** Called each time the queue has been said to its end (not on stop). */
    onDrained(callback: () => void) {
      drained = callback;
    },
  };
}

export type SpeechPlayback = ReturnType<typeof useSpeechPlayback>;
