<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { api } from '../../api/client';
import { useLiveDictation } from '../../composables/dictation';
import { usePastedImages } from '../../composables/usePastedImages';
import { DELIVERY_TEXT, deliveryOf } from '../../orchestration/send';
import { useFocus } from '../../stores/focus';
import { useOpenNode } from '../../composables/useOpenNode';
import { useRecipient } from '../../composables/useRecipient';
import { useTasks } from '../../stores/tasks';
import { useThreads } from '../../stores/threads';
import { useUi } from '../../stores/ui';
import { useVoice } from '../../stores/voice';
import { useWorkspaces } from '../../stores/workspaces';
import MicButton from '../shared/MicButton.vue';
import RecipientMenu from '../shared/RecipientMenu.vue';
import FocusChip from './FocusChip.vue';
import VoiceBar from './VoiceBar.vue';
import VoiceButton from './VoiceButton.vue';

/**
 * The composer (spec §2): "To: X ▾" first, then what sending does. A running recipient gets the
 * message when its turn ends, so it can always be sent; Stop is on the working line.
 */
const workspaces = useWorkspaces();
const recipient = useRecipient();
const node = useOpenNode();
const threads = useThreads();
const tasks = useTasks();
const focus = useFocus();
const ui = useUi();
const voice = useVoice();
// Voice talks with one agent: once the composer's "To" is someone else, that session ends.
watch(
  () => recipient.agent?.id,
  (to) => {
    if (voice.agent && to !== voice.agent) voice.stop();
  },
);
const text = ref('');
const field = ref<HTMLTextAreaElement>();
const { images, paste, remove, take } = usePastedImages((message) => ui.report(message));

const agent = computed(() => recipient.agent);
const aboutTask = computed(() => tasks.tasks.find((task) => task.id === recipient.about));
const running = computed(() => agent.value?.status === 'running');
/** Its turn waits on an allow or a deny. */
const asking = computed(() => threads.permissions.some((request) => request.agent === agent.value?.id && request.status === 'pending'));
/** No agent yet in an orchestrated workspace opened by name: what is sent becomes the goal. */
const firstMessage = computed(() => !agent.value && node.awaitingGoal.value);
const placeholder = computed(() => (agent.value ? `Message ${agent.value.name}…` : firstMessage.value ? 'What is this workspace for?' : ''));
const working = computed(() => {
  if (asking.value) return 'Waiting for your answer';
  const last = threads.steps.filter((s) => s.agent === agent.value?.id && s.kind === 'tool').at(-1);
  return last?.kind === 'tool' ? `${last.tool} ${last.summary}` : 'Thinking…';
});
/** What sending does, said before you send. */
const outcome = computed(() => (agent.value ? DELIVERY_TEXT[deliveryOf(agent.value)] : ''));

const canSend = computed(() => (firstMessage.value ? text.value.trim() !== '' : (text.value.trim() !== '' || images.value.length > 0) && !!agent.value));

/** One line, growing with what is typed up to the CSS limit. */
watch(text, async () => {
  await nextTick();
  const el = field.value;
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = `${el.scrollHeight}px`;
});

const send = async () => {
  const message = text.value.trim();
  if (!canSend.value || !workspaces.currentId) return;
  const { upload, restore } = take();
  if (firstMessage.value) {
    const ws = workspaces.currentId;
    text.value = '';
    let started;
    try {
      started = await workspaces.begin(message);
    } catch (error) {
      text.value = message;
      restore();
      ui.report(error);
      return;
    }
    // The goal is text; images pasted with it follow straight after, to the orchestrator just started.
    if (started && upload.length > 0) await api.sendMessage(ws, started.id, '', focus.focus, upload).catch(ui.report);
    return;
  }
  text.value = '';
  try {
    await api.sendMessage(workspaces.currentId, agent.value!.id, message, focus.focus, upload, recipient.about);
  } catch (error) {
    text.value = message;
    restore();
    ui.report(error);
  }
};

/** Dictated text goes where the cursor is, live while speaking, without focusing the box. */
const dictation = useLiveDictation(field, text);

const stop = () => {
  if (workspaces.currentId && agent.value) void api.stop(workspaces.currentId, agent.value.id).catch(ui.report);
};
</script>

<template>
  <form class="composer" @submit.prevent="send">
    <div v-if="running || asking" class="working">
      <span>● {{ working }}</span>
      <button type="button" class="stop" @click="stop">Stop</button>
    </div>
    <p v-if="firstMessage" class="to"><span class="outcome">Your first message becomes the goal and starts the orchestrator.</span></p>
    <p v-else class="to">
      <RecipientMenu :to="agent?.id" :picked="recipient.isPicked" prefix="To:" @pick="recipient.pick" />
      <span v-if="agent" class="outcome">{{ outcome }}<template v-if="aboutTask"> · about {{ aboutTask.id }} “{{ aboutTask.title }}”</template></span>
    </p>
    <FocusChip />
    <VoiceBar />
    <div v-if="images.length > 0" class="images">
      <span v-for="(image, i) in images" :key="image.id" class="image">
        <img :src="image.url" alt="Pasted image" />
        <button type="button" :aria-label="`Remove image ${i + 1}`" @click="remove(image.id)">×</button>
      </span>
    </div>
    <div class="box">
      <textarea
        ref="field"
        v-model="text"
        rows="1"
        aria-label="Message"
        :placeholder="placeholder"
        :disabled="!agent && !firstMessage"
        :class="{ dictating: dictation.live.value }"
        @keydown.enter.exact.prevent="send"
        @paste="paste"
      />
      <MicButton :disabled="!agent && !firstMessage" @partial="dictation.partial" @piece="dictation.piece" @heard="dictation.heard" />
      <VoiceButton :agent="agent?.id" />
      <button class="round" type="submit" aria-label="Send" title="Send" :disabled="!canSend">
        <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 13V3M3.5 7.5L8 3l4.5 4.5" /></svg>
      </button>
    </div>
  </form>
</template>

<style scoped>
.composer {
  flex: none;
  padding: 6px 12px 12px;
  background: var(--surface);
}
.working {
  display: flex;
  min-width: 0;
  margin: 0 4px 6px;
  font: 12px var(--mono);
  color: var(--accent);
}
.working .stop {
  flex: none;
  padding: 0 4px;
  border: 0;
  background: none;
  color: var(--del);
  font: 600 12px var(--sans);
}
.working span {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.to {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 4px 6px;
  color: var(--muted);
  font-size: 12px;
}
.outcome {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.images {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 0 2px 8px;
}
.image {
  position: relative;
}
.image img {
  display: block;
  width: 56px;
  height: 56px;
  border: 1px solid var(--line);
  border-radius: 8px;
  object-fit: cover;
}
.image button {
  position: absolute;
  top: -6px;
  right: -6px;
  width: 18px;
  height: 18px;
  padding: 0;
  border: 1px solid var(--line);
  border-radius: 50%;
  background: var(--surface);
  font-size: 12px;
  line-height: 1;
  color: var(--ink);
}
.box {
  display: flex;
  align-items: flex-end;
  gap: 8px;
  padding: 5px 5px 5px 13px;
  border-radius: 20px;
  background: var(--bg);
}
.box:focus-within {
  box-shadow: inset 0 0 0 1px var(--accent);
}
textarea {
  flex: 1;
  min-width: 0;
  max-height: 160px;
  padding: 5px 0;
  border: 0;
  outline: none;
  background: none;
  color: inherit;
  font: inherit;
  line-height: 1.45;
  resize: none;
}
/* Muted while Whisper's live preview is in the box, until it is final. */
textarea.dictating {
  color: var(--muted);
}
.round {
  flex: none;
  width: 30px;
  height: 30px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: var(--accent);
  color: var(--on-accent);
}
.round:disabled {
  opacity: 0.45;
}
</style>
