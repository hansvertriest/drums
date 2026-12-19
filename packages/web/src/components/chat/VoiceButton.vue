<script setup lang="ts">
import { computed } from 'vue';
import { canRecord, useSpeech } from '../../stores/speech';
import { useVoice } from '../../stores/voice';

/**
 * Voice mode for `agent`: tap to talk with it in the last chosen mode (hands-free or push to talk), tap again to end. Next to the dictation
 * mic; only there when the server can transcribe and the browser can record. The state of the
 * session shows in `VoiceBar`.
 */
const props = defineProps<{ agent?: string; disabled?: boolean }>();

const speech = useSpeech();
const voice = useVoice();
const shown = computed(() => speech.transcribe && canRecord());
const on = computed(() => !!props.agent && voice.agent === props.agent);
const label = computed(() => (on.value ? 'End voice mode' : voice.mode === 'push-to-talk' ? 'Talk, push to talk' : 'Talk hands-free'));

/** Synchronous within the tap: iOS gives audio and the microphone only there. */
const toggle = () => {
  if (on.value) voice.stop();
  else if (props.agent) voice.start(props.agent);
};
</script>

<template>
  <button
    v-if="shown"
    type="button"
    class="voice"
    :class="{ on }"
    :aria-label="label"
    :title="label"
    :aria-pressed="on"
    :disabled="disabled || !agent"
    @mousedown.prevent
    @click="toggle"
  >
    <svg width="17" height="17" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true">
      <path d="M2 6.5v3M5 4v8M8 2v12M11 4v8M14 6.5v3" />
    </svg>
  </button>
</template>

<style scoped>
/* 40px like the mic: a fingertip's worth. */
.voice {
  flex: none;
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
.voice.on {
  color: var(--on-accent);
  background: var(--accent);
}
.voice:disabled {
  opacity: 0.45;
}
</style>
