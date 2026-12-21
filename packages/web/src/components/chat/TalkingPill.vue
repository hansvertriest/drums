<script setup lang="ts">
/** @mechanic voice-conversation */
import { computed, onBeforeUnmount, onMounted } from 'vue';
import { useAgents } from '../../stores/agents';
import { useVoice } from '../../stores/voice';

/**
 * While an agent's reply is read aloud: who is talking, over everything else on the page. A tap, or Esc, stops the
 * reading, not the agent's turn. Mounted once, at the app's root.
 */
const voice = useVoice();
const agents = useAgents();

const name = computed(() => (voice.agent ? agents.nameOf(voice.agent) : ''));

/** Esc stops the talking first: in the capture phase, so a dialog under the pill stays open. */
const onKey = (event: KeyboardEvent) => {
  if (event.key !== 'Escape' || !voice.talking || event.isComposing) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  voice.stopTalking();
};
onMounted(() => window.addEventListener('keydown', onKey, true));
onBeforeUnmount(() => window.removeEventListener('keydown', onKey, true));
</script>

<template>
  <button v-if="voice.talking" type="button" class="talking-pill" :aria-label="`Stop ${name} talking`" @click="voice.stopTalking()">
    <span class="bars" aria-hidden="true"><i /><i /><i /></span>
    <span class="who">{{ name }}</span>
    <span class="stop" aria-hidden="true">Stop</span>
  </button>
</template>

<style scoped>
/* Above every overlay in the app (the highest below is ConnectionLost's 70). */
.talking-pill {
  position: fixed;
  z-index: 80;
  /* Below the tab bar and the header. */
  top: calc(env(safe-area-inset-top, 0px) + 108px);
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 10px;
  max-width: calc(100vw - 32px);
  min-height: 44px;
  padding: 0 8px 0 14px;
  border: 1px solid var(--line);
  border-radius: 22px;
  background: var(--surface);
  color: var(--ink);
  font: 600 13px var(--sans);
  box-shadow: 0 8px 24px var(--shadow);
  cursor: pointer;
  touch-action: manipulation;
}
.talking-pill:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.who {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.stop {
  flex: none;
  padding: 4px 10px;
  border-radius: 14px;
  background: var(--accent);
  color: var(--surface);
  font-size: 12px;
}
.bars {
  flex: none;
  display: flex;
  align-items: center;
  gap: 2px;
  height: 14px;
}
.bars i {
  width: 3px;
  height: 100%;
  border-radius: 2px;
  background: var(--accent);
  animation: talk 0.9s ease-in-out infinite;
}
.bars i:nth-child(2) {
  animation-delay: -0.3s;
}
.bars i:nth-child(3) {
  animation-delay: -0.6s;
}
@keyframes talk {
  0%,
  100% {
    transform: scaleY(0.35);
  }
  50% {
    transform: scaleY(1);
  }
}
@media (prefers-reduced-motion: reduce) {
  .bars i {
    animation: none;
  }
}
</style>
