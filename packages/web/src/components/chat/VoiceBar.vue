<script setup lang="ts">
import { computed } from 'vue';
import { useAgents } from '../../stores/agents';
import { useVoice } from '../../stores/voice';
import type { VoiceState } from '../../voice/voice-conversation';

/** While voice mode is on: who you talk with, what the session is doing, stop (while it speaks), mute and end. Wraps at phone widths. */
const voice = useVoice();
const agents = useAgents();

const LABELS: Record<VoiceState, string> = {
  off: '',
  starting: 'Starting…',
  listening: 'Listening',
  hearing: 'Hearing you',
  transcribing: 'Transcribing…',
  waiting: 'Thinking…',
  speaking: 'Speaking',
};
const label = computed(() => LABELS[voice.state]);
const name = computed(() => (voice.agent ? agents.nameOf(voice.agent) : ''));
</script>

<template>
  <div v-if="voice.agent" class="voice-bar" :class="voice.state" role="status" aria-live="polite">
    <span class="dot" aria-hidden="true" />
    <span class="what"><b>{{ label }}</b><template v-if="name"> · voice with {{ name }}</template></span>
    <button v-if="voice.state === 'speaking'" type="button" class="action" @click="voice.interrupt()">Stop</button>
    <button type="button" class="action" :aria-pressed="voice.muted" @click="voice.toggleMute()">{{ voice.muted ? 'Unmute' : 'Mute' }}</button>
    <button type="button" class="action end" @click="voice.stop()">End</button>
  </div>
</template>

<style scoped>
.voice-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  margin: 0 4px 6px;
  font-size: 12px;
  color: var(--muted);
}
.dot {
  flex: none;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--muted);
}
.listening .dot {
  background: var(--add);
}
.hearing .dot {
  background: var(--add);
  animation: pulse 0.9s ease-in-out infinite;
}
.transcribing .dot,
.waiting .dot {
  background: var(--mod);
}
.speaking .dot {
  background: var(--accent);
  animation: pulse 0.9s ease-in-out infinite;
}
.what {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.what b {
  color: var(--ink);
  font-weight: 600;
}
/* Fingertip-sized targets on a phone, without taking a row of their own. */
.action {
  flex: none;
  min-height: 32px;
  padding: 0 8px;
  border: 0;
  border-radius: 8px;
  background: none;
  color: var(--accent);
  font: 600 12px var(--sans);
  touch-action: manipulation;
}
.action.end {
  color: var(--del);
}
@keyframes pulse {
  50% {
    opacity: 0.35;
  }
}
@media (prefers-reduced-motion: reduce) {
  .dot {
    animation: none !important;
  }
}
</style>
