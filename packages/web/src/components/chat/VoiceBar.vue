<script setup lang="ts">
import { computed } from 'vue';
import { useAgents } from '../../stores/agents';
import { useVoice } from '../../stores/voice';
import type { VoiceState } from '../../voice/voice-conversation';

/**
 * While voice mode is on: who you talk with, what the session is doing, the mode, mute and end. In push to talk, also
 * the hold-to-talk button; its hold and the Space key are `talk-control`'s. Stopping a reply is the `TalkingPill`'s.
 * Wraps at phone widths.
 */
const voice = useVoice();
const agents = useAgents();

const LABELS: Record<VoiceState, string> = {
  off: '',
  starting: 'Starting…',
  listening: 'Listening',
  ready: 'Ready',
  hearing: 'Hearing you',
  transcribing: 'Transcribing…',
  waiting: 'Thinking…',
  speaking: 'Speaking',
};
const pushToTalk = computed(() => voice.mode === 'push-to-talk');
const label = computed(() => (pushToTalk.value && voice.state === 'hearing' ? 'Recording' : LABELS[voice.state]));
const name = computed(() => (voice.agent ? agents.nameOf(voice.agent) : ''));
</script>

<template>
  <div v-if="voice.agent" class="voice-bar" :class="[voice.state, { held: voice.held }]">
    <span class="status" role="status" aria-live="polite">
      <span class="dot" aria-hidden="true" />
      <span class="what"><b>{{ label }}</b><template v-if="name"> · voice with {{ name }}</template></span>
    </span>
    <span class="modes" role="group" aria-label="Voice mode">
      <button type="button" class="mode hands-free" :aria-pressed="!pushToTalk" title="Listen all the time" @click="voice.setMode('hands-free')">
        Hands-free
      </button>
      <button type="button" class="mode push-to-talk" :aria-pressed="pushToTalk" title="Listen only while you hold to talk" @click="voice.setMode('push-to-talk')">
        Push to talk
      </button>
    </span>
    <button
      v-if="pushToTalk"
      type="button"
      class="talk"
      data-talk-button
      :aria-pressed="voice.held"
      :aria-label="voice.held ? 'Recording: let go to send' : 'Hold to talk, or hold Space'"
      @pointerdown.prevent="voice.hold($event)"
      @pointerup="voice.letGo()"
      @pointercancel="voice.letGo()"
      @lostpointercapture="voice.letGo()"
      @contextmenu.prevent
    >
      <span class="rec" aria-hidden="true" />{{ voice.held ? 'Let go to send' : 'Hold to talk' }}<kbd v-if="!voice.held" aria-hidden="true">Space</kbd>
    </button>
    <button type="button" class="action mute" :aria-pressed="voice.muted" @click="voice.toggleMute()">{{ voice.muted ? 'Unmute' : 'Mute' }}</button>
    <button type="button" class="action end" @click="voice.stop()">End</button>
  </div>
</template>

<style scoped>
.voice-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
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
.status {
  flex: 1 1 160px;
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.listening .dot,
.ready .dot {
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
.modes {
  flex: none;
  display: inline-flex;
  border: 1px solid var(--line);
  border-radius: 8px;
  overflow: hidden;
}
.mode {
  min-height: 30px;
  padding: 0 8px;
  border: 0;
  background: none;
  color: var(--muted);
  font: 600 12px var(--sans);
  touch-action: manipulation;
}
.mode[aria-pressed='true'] {
  background: var(--accent);
  color: var(--on-accent);
}
/* Held with a thumb on a phone: big, no text selection, no long-press menu. */
.talk {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 36px;
  padding: 0 12px;
  border: 1px solid var(--accent);
  border-radius: 18px;
  background: none;
  color: var(--accent);
  font: 600 12px var(--sans);
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
}
.talk .rec {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: currentColor;
}
.held .talk {
  border-color: var(--del);
  background: var(--del);
  color: var(--on-accent);
}
.held .talk .rec {
  animation: pulse 0.9s ease-in-out infinite;
}
.held .dot {
  background: var(--del);
}
kbd {
  padding: 0 4px;
  border: 1px solid var(--line);
  border-radius: 4px;
  color: var(--muted);
  font: 500 11px var(--mono, monospace);
}
@media (hover: none) {
  kbd {
    display: none;
  }
}
@keyframes pulse {
  50% {
    opacity: 0.35;
  }
}
@media (prefers-reduced-motion: reduce) {
  .dot,
  .talk .rec {
    animation: none !important;
  }
}
</style>
