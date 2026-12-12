import { defineStore } from 'pinia';
import { ref } from 'vue';
import { api } from '../api/client';

/** The browser can record: it needs a secure page (https or localhost) for the microphone. */
export const canRecord = () => typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getUserMedia === 'function' && typeof MediaRecorder !== 'undefined';

/** Whether dictation is on offer: the server has a Whisper server that answers, and this browser can record. */
export const useSpeech = defineStore('speech', () => {
  const available = ref(false);

  /** Asked on load and whenever the window comes back; the server caches its probe. */
  const check = async () => {
    if (!canRecord()) {
      available.value = false;
      return;
    }
    try {
      available.value = (await api.speech()).available;
    } catch {
      available.value = false;
    }
  };

  return { available, check };
});
