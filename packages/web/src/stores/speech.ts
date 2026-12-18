import { defineStore } from 'pinia';
import { ref } from 'vue';
import { api } from '../api/client';

/** The browser can record: it needs a secure page (https or localhost) for the microphone. */
export const canRecord = () => typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getUserMedia === 'function' && typeof MediaRecorder !== 'undefined';

/** How often to look again while Whisper or the TTS server is away, so what they offer comes back without a reload. */
export const RECHECK_MS = 60_000;

/**
 * What speech is on offer. `transcribe`: dictation, when the server has a Whisper server that answers and this browser can record.
 * `speak`: reading aloud, when the server has a TTS server that answers and this browser can record, since voice is a conversation.
 */
export const useSpeech = defineStore('speech', () => {
  const transcribe = ref(false);
  const speak = ref(false);
  let watching = false;
  let timer: ReturnType<typeof setInterval> | undefined;

  /** Look again every minute while watching and something is unavailable; stop once all answer. */
  const sync = () => {
    if (watching && !(transcribe.value && speak.value) && canRecord()) {
      timer ??= setInterval(() => void check(), RECHECK_MS);
    } else {
      clearInterval(timer);
      timer = undefined;
    }
  };

  /** Asked on load and whenever the window comes back; the server caches its probe. */
  const check = async () => {
    // Voice is a conversation: without a microphone neither is offered, and the server isn't asked.
    if (!canRecord()) {
      transcribe.value = false;
      speak.value = false;
    } else {
      try {
        ({ transcribe: transcribe.value, speak: speak.value } = await api.speech());
      } catch {
        transcribe.value = false;
        speak.value = false;
      }
    }
    sync();
  };

  /** Start or stop looking again while unavailable: the app does this while it is mounted. */
  const watch = (on: boolean) => {
    watching = on;
    sync();
  };

  return { transcribe, speak, check, watch };
});
