import { defineStore } from 'pinia';
import { ref } from 'vue';
import { api } from '../api/client';

/** The browser can record: it needs a secure page (https or localhost) for the microphone. */
export const canRecord = () => typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getUserMedia === 'function' && typeof MediaRecorder !== 'undefined';

/** How often to look again while Whisper is away, so the button comes back without a reload. */
export const RECHECK_MS = 60_000;

/** Whether dictation is on offer: the server has a Whisper server that answers, and this browser can record. */
export const useSpeech = defineStore('speech', () => {
  const available = ref(false);
  let watching = false;
  let timer: ReturnType<typeof setInterval> | undefined;

  /** Look again every minute while watching and unavailable; stop once it answers. */
  const sync = () => {
    if (watching && !available.value && canRecord()) {
      timer ??= setInterval(() => void check(), RECHECK_MS);
    } else {
      clearInterval(timer);
      timer = undefined;
    }
  };

  /** Asked on load and whenever the window comes back; the server caches its probe. */
  const check = async () => {
    if (!canRecord()) {
      available.value = false;
    } else {
      try {
        available.value = (await api.speech()).available;
      } catch {
        available.value = false;
      }
    }
    sync();
  };

  /** Start or stop looking again while unavailable: the app does this while it is mounted. */
  const watch = (on: boolean) => {
    watching = on;
    sync();
  };

  return { available, check, watch };
});
