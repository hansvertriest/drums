<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';
import { api } from '../../api/client';
import { CHUNK_MS, PARTIAL_EVERY_MS, PIECE_MS, recordingSoFar, recordingType } from '../../composables/dictation';
import { canRecord, useSpeech } from '../../stores/speech';

/**
 * Dictation: tap to record, tap again to stop. While recording, what Whisper heard so far comes out
 * as `partial` about every 2 s; each `partial` replaces the one before. A long dictation is cut into
 * pieces of about 25 s: a finished piece comes out as `piece`, and the last as `heard` on stop.
 * Only there when the server has a Whisper server that answers and the browser can record.
 */
const emit = defineEmits<{ partial: [text: string]; piece: [text: string]; heard: [text: string] }>();
defineProps<{ disabled?: boolean }>();

const speech = useSpeech();
const state = ref<'idle' | 'starting' | 'recording' | 'transcribing'>('idle');
const error = ref<string>();
const shown = computed(() => speech.transcribe && canRecord());

/** Long enough for a thought, short enough for Whisper's 120 s on the server. Over the whole dictation. */
const MAX_RECORDING_MS = 3 * 60_000;
let stream: MediaStream | undefined;
/** The recorder of the current piece, and the chunks it handed over. */
let recorder: MediaRecorder | undefined;
let chunks: Blob[] = [];
let pieceStarted = 0;
/** What the last partial of the current piece said: kept if the piece's own transcription fails. */
let lastPartial = '';
/** Bumped by every new piece and by stop, so a partial that answers later is dropped. */
let generation = 0;
/** Requests to Whisper in flight; a partial waits until there are none, as Whisper does one at a time. */
let inFlight = 0;
/** The finished pieces, transcribed and handed over in order. */
let pieces: Promise<void> = Promise.resolve();
let heardAny = false;
let errorTimer: ReturnType<typeof setTimeout> | undefined;
let limitTimer: ReturnType<typeof setTimeout> | undefined;
let ticker: ReturnType<typeof setInterval> | undefined;
let unmounted = false;

const fail = (message: string) => {
  error.value = message;
  clearTimeout(errorTimer);
  errorTimer = setTimeout(() => (error.value = undefined), 5000);
};

const stopTracks = (media: MediaStream | undefined) => media?.getTracks().forEach((track) => track.stop());

const release = () => {
  clearTimeout(limitTimer);
  clearInterval(ticker);
  stopTracks(stream);
  stream = undefined;
  recorder = undefined;
};

/** The server wants the bare type, as `audio/webm`, not `audio/webm;codecs=opus`. */
const bareType = (current: MediaRecorder, parts: Blob[]) => (current.mimeType || recordingType() || parts[0]?.type || 'audio/webm').split(';')[0]!;

/** A recorder for a new piece, recording into chunks of its own. */
const startPiece = (media: MediaStream) => {
  const type = recordingType();
  const own: Blob[] = [];
  const current = new MediaRecorder(media, type ? { mimeType: type } : undefined);
  current.ondataavailable = (event) => {
    if (event.data.size > 0) own.push(event.data);
  };
  current.start(CHUNK_MS);
  recorder = current;
  chunks = own;
  pieceStarted = Date.now();
  lastPartial = '';
  generation++;
};

/** Stops a piece's recorder; its whole recording once the last chunk is in. */
const endPiece = (current: MediaRecorder, own: Blob[]) =>
  new Promise<Blob>((resolve) => {
    current.onstop = () => resolve(recordingSoFar(own, bareType(current, own)));
    if (current.state !== 'inactive') current.stop();
    else resolve(recordingSoFar(own, bareType(current, own)));
  });

const sendPartial = async () => {
  const mine = generation;
  const current = recorder!;
  inFlight++;
  try {
    const { text } = await api.transcribe(recordingSoFar(chunks, bareType(current, chunks)));
    // A newer piece or a stop came first: this one is stale.
    if (mine !== generation || state.value !== 'recording' || unmounted) return;
    lastPartial = text;
    emit('partial', text);
  } catch {
    // A preview that failed is skipped; recording goes on.
  } finally {
    inFlight--;
  }
};

/** Makes the current piece final and starts the next on the same stream, so hardly anything is missed. */
const nextPiece = () => {
  const ended = endPiece(recorder!, chunks);
  const shownBefore = lastPartial;
  startPiece(stream!);
  inFlight++;
  pieces = pieces.then(async () => {
    try {
      const audio = await ended;
      if (unmounted) return;
      const text = audio.size > 0 ? await api.transcribe(audio).then((r) => r.text, () => shownBefore) : shownBefore;
      if (unmounted) return;
      if (text) heardAny = true;
      emit('piece', text);
    } finally {
      inFlight--;
    }
  });
};

const tick = () => {
  if (state.value !== 'recording' || !recorder) return;
  if (Date.now() - pieceStarted >= PIECE_MS) nextPiece();
  else if (inFlight === 0 && document.visibilityState !== 'hidden' && chunks.length > 0) void sendPartial();
};

const finish = async () => {
  if (state.value !== 'recording' || !recorder) return;
  state.value = 'transcribing';
  generation++;
  const shownBefore = lastPartial;
  const ended = endPiece(recorder, chunks);
  clearInterval(ticker);
  clearTimeout(limitTimer);
  const audio = await ended;
  release();
  await pieces;
  if (unmounted) return;
  try {
    const text = audio.size > 0 ? (await api.transcribe(audio)).text : '';
    if (unmounted) return;
    if (text || shownBefore) emit('heard', text);
    if (!text && !heardAny) fail('Nothing was heard.');
  } catch {
    if (unmounted) return;
    // Keep what the last partial showed, which beats nothing.
    if (shownBefore) emit('heard', shownBefore);
    fail('Whisper could not transcribe that.');
  } finally {
    if (!unmounted) state.value = 'idle';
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
  heardAny = false;
  inFlight = 0;
  pieces = Promise.resolve();
  try {
    startPiece(media);
    limitTimer = setTimeout(() => void finish(), MAX_RECORDING_MS);
    ticker = setInterval(tick, PARTIAL_EVERY_MS);
    state.value = 'recording';
  } catch {
    release();
    state.value = 'idle';
    fail('Recording is not supported here.');
  }
};

const toggle = () => {
  if (state.value === 'recording') void finish();
  else if (state.value === 'idle') void start();
};

onBeforeUnmount(() => {
  unmounted = true;
  generation++;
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
