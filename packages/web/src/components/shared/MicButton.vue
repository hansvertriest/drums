<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';
import { api } from '../../api/client';
import { recordingType } from '../../composables/dictation';
import { canRecord, useSpeech } from '../../stores/speech';

/**
 * Dictation: tap to record, tap again to stop, and Whisper's text comes out as `heard`.
 * Only there when the server has a Whisper server that answers and the browser can record.
 */
const emit = defineEmits<{ heard: [text: string] }>();
defineProps<{ disabled?: boolean }>();

const speech = useSpeech();
const state = ref<'idle' | 'starting' | 'recording' | 'transcribing'>('idle');
const error = ref<string>();
const shown = computed(() => speech.available && canRecord());

/** Long enough for a thought, short enough for Whisper's 120 s on the server. */
const MAX_RECORDING_MS = 3 * 60_000;

let recorder: MediaRecorder | undefined;
let stream: MediaStream | undefined;
let errorTimer: ReturnType<typeof setTimeout> | undefined;
let limitTimer: ReturnType<typeof setTimeout> | undefined;
let unmounted = false;

const fail = (message: string) => {
  error.value = message;
  clearTimeout(errorTimer);
  errorTimer = setTimeout(() => (error.value = undefined), 5000);
};

const stopTracks = (media: MediaStream | undefined) => media?.getTracks().forEach((track) => track.stop());

const release = () => {
  clearTimeout(limitTimer);
  stopTracks(stream);
  stream = undefined;
  recorder = undefined;
};

const transcribe = async (audio: Blob) => {
  if (audio.size === 0) {
    state.value = 'idle';
    return;
  }
  state.value = 'transcribing';
  try {
    const { text } = await api.transcribe(audio);
    if (text) emit('heard', text);
    else fail('Nothing was heard.');
  } catch {
    fail('Whisper could not transcribe that.');
  } finally {
    state.value = 'idle';
  }
};

const start = async () => {
  error.value = undefined;
  state.value = 'starting';
  let media: MediaStream;
  try {
    // The first await of the tap: iOS gives the microphone only within the user's gesture.
    media = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch {
    if (!unmounted) {
      state.value = 'idle';
      fail('No access to the microphone.');
    }
    return;
  }
  // Gone, or no longer wanted, while the browser was asking: don't leave the mic on.
  if (unmounted || state.value !== 'starting') {
    stopTracks(media);
    return;
  }
  stream = media;
  try {
    const type = recordingType();
    const chunks: Blob[] = [];
    const current = new MediaRecorder(media, type ? { mimeType: type } : undefined);
    recorder = current;
    current.ondataavailable = (event) => {
      if (event.data.size > 0) chunks.push(event.data);
    };
    current.onstop = () => {
      // The server wants the bare type, as `audio/webm`, not `audio/webm;codecs=opus`.
      const recorded = (current.mimeType || type || chunks[0]?.type || 'audio/webm').split(';')[0]!;
      release();
      void transcribe(new Blob(chunks, { type: recorded }));
    };
    current.start();
    limitTimer = setTimeout(() => {
      if (current.state !== 'inactive') current.stop();
    }, MAX_RECORDING_MS);
    state.value = 'recording';
  } catch {
    release();
    state.value = 'idle';
    fail('Recording is not supported here.');
  }
};

const toggle = () => {
  if (state.value === 'recording') recorder?.stop();
  else if (state.value === 'idle') void start();
};

onBeforeUnmount(() => {
  unmounted = true;
  clearTimeout(errorTimer);
  if (recorder && recorder.state !== 'inactive') {
    recorder.onstop = null;
    recorder.stop();
  }
  release();
});

const label = computed(() => ({ idle: 'Dictate', starting: 'Starting the microphone…', recording: 'Stop dictating', transcribing: 'Transcribing…' })[state.value]);
</script>

<template>
  <span v-if="shown" class="mic-wrap">
    <span v-if="error" class="mic-error" role="alert">{{ error }}</span>
    <span v-else-if="state === 'transcribing'" class="mic-note" aria-live="polite">Transcribing…</span>
    <button
      type="button"
      class="mic"
      :class="state"
      :aria-label="label"
      :title="label"
      :aria-pressed="state === 'recording'"
      :disabled="disabled || state === 'transcribing'"
      @mousedown.prevent
      @click="toggle"
    >
      <svg v-if="state === 'recording'" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><rect x="3" y="3" width="10" height="10" rx="2" fill="currentColor" /></svg>
      <span v-else-if="state === 'transcribing'" class="spinner" aria-hidden="true" />
      <svg v-else width="17" height="17" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <rect x="5.5" y="1.5" width="5" height="8.5" rx="2.5" />
        <path d="M3 7.5a5 5 0 0 0 10 0M8 12.5v2" />
      </svg>
    </button>
  </span>
</template>

<style scoped>
.mic-wrap {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
/* 40px: a fingertip's worth on a tablet. */
.mic {
  position: relative;
  width: 40px;
  height: 40px;
  margin: -5px 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: none;
  color: var(--muted);
  touch-action: manipulation;
}
.mic.recording {
  color: var(--surface);
  background: var(--del);
  animation: pulse 1.2s ease-in-out infinite;
}
.mic:disabled {
  opacity: 0.45;
}
.spinner {
  width: 14px;
  height: 14px;
  border: 2px solid currentColor;
  border-right-color: transparent;
  border-radius: 50%;
  animation: spin 0.8s linear infinite;
}
.mic-error,
.mic-note {
  max-width: 180px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
}
.mic-error {
  color: var(--del);
}
.mic-note {
  color: var(--muted);
}
@keyframes pulse {
  50% {
    box-shadow: 0 0 0 6px color-mix(in srgb, var(--del) 25%, transparent);
  }
}
@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
@media (prefers-reduced-motion: reduce) {
  .mic.recording,
  .spinner {
    animation: none;
  }
}
</style>
