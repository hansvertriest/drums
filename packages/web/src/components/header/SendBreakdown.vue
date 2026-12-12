<script setup lang="ts">
import type { AgentId } from '@drums/protocol';
import { computed, ref } from 'vue';
import { api } from '../../api/client';
import { useLiveDictation } from '../../composables/dictation';
import { useSendGroups } from '../../composables/useSendGroups';
import { DELIVERY_TEXT, deliveryOf } from '../../orchestration/send';
import { useAgents } from '../../stores/agents';
import { useRecipient } from '../../composables/useRecipient';
import { useUi } from '../../stores/ui';
import { useWorkspaces } from '../../stores/workspaces';
import HeldRow from '../chat/HeldRow.vue';
import MicButton from '../shared/MicButton.vue';
import RecipientMenu from '../shared/RecipientMenu.vue';
import ResponsivePanel from '../shared/ResponsivePanel.vue';

/**
 * What Send takes, grouped by recipient (spec §5.2): each group with a checkbox and a recipient
 * chip, what is already held for a running recipient, and the overall note.
 */
const workspaces = useWorkspaces();
const agents = useAgents();
const recipient = useRecipient();
const ui = useUi();

const recipients = ref<Record<AgentId, AgentId>>({});
const skipped = ref(new Set<AgentId>());
const overall = ref('');
const noteField = ref<HTMLTextAreaElement>();
const dictation = useLiveDictation(noteField, overall);
const sending = ref(false);
const { groups } = useSendGroups(recipients);

const agentOf = (id: AgentId) => agents.open.find((agent) => agent.id === id);
const isRunning = (id: AgentId) => agentOf(id)?.status === 'running';
/** After a plain Stop the agent is idle and its held messages stay held: Send now sends them. */
const sendNowLabel = (id: AgentId) => (isRunning(id) ? 'Stop and send now' : 'Send now');
const heldFor = (id: AgentId) => agents.held.filter((message) => message.agent === id);
const deliveryText = (id: AgentId) => {
  const agent = agentOf(id);
  return agent ? DELIVERY_TEXT[deliveryOf(agent)] : '';
};
/** Agents with something held but nothing new in this Send: their held messages still show. */
const heldOnly = computed(() => [...new Set(agents.held.map((message) => message.agent))].filter((id) => !groups.value.some((group) => group.to === id)));

const included = computed(() => groups.value.filter((group) => !skipped.value.has(group.key)));
const note = computed(() => overall.value.trim());
const canSend = computed(() => !sending.value && (included.value.length > 0 || note.value.length > 0));

const pick = (key: AgentId, to: AgentId) => {
  const next = { ...recipients.value };
  if (to === key) delete next[key];
  else next[key] = to;
  recipients.value = next;
};
const toggle = (key: AgentId) => {
  const next = new Set(skipped.value);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  skipped.value = next;
};

const send = async () => {
  if (!workspaces.currentId || !canSend.value) return;
  sending.value = true;
  try {
    const changed = Object.fromEntries(Object.entries(recipients.value).filter(([key]) => groups.value.some((group) => group.key === key)));
    const skip = groups.value.filter((group) => skipped.value.has(group.key)).map((group) => group.key);
    await api.send(workspaces.currentId, {
      ...(note.value ? { overall: note.value } : {}),
      // With nothing to go with, the note goes to the composer's recipient.
      ...(included.value.length === 0 && recipient.id ? { to: recipient.id } : {}),
      ...(Object.keys(changed).length > 0 ? { recipients: changed } : {}),
      ...(skip.length > 0 ? { skip } : {}),
    });
    overall.value = '';
    recipients.value = {};
    skipped.value = new Set();
    ui.sendOpen = false;
  } catch (error) {
    ui.report(error);
  } finally {
    sending.value = false;
  }
};

const sendNow = (agent: AgentId) => {
  if (workspaces.currentId) void api.sendNow(workspaces.currentId, agent).catch(ui.report);
};
const cancel = (id: string) => {
  if (workspaces.currentId) void api.cancelHeld(workspaces.currentId, id).catch(ui.report);
};
</script>

<template>
  <ResponsivePanel class="breakdown" label="Send" dismiss-trigger="[data-send-trigger]" keep-on-frame-focus :style="{ top: '56px', right: '14px', width: '400px' }" @close="ui.sendOpen = false">
    <h4>Send</h4>
    <section v-for="group in groups" :key="group.key" class="group" :class="{ skipped: skipped.has(group.key) }" :data-group="group.key">
      <div class="to">
        <input type="checkbox" :checked="!skipped.has(group.key)" :aria-label="`Include ${agents.nameOf(group.to)}`" @change="toggle(group.key)" />
        <RecipientMenu :to="group.to" :picked="group.changed" prefix="→" @pick="pick(group.key, $event)" />
        <span v-if="isRunning(group.to) || heldFor(group.to).length > 0" class="tag">Held</span>
        <small>{{ deliveryText(group.to) }}</small>
      </div>
      <p v-if="group.changed" class="changed">
        Changed from {{ agents.nameOf(group.key) }} ({{ group.items.length > 0 ? 'latest editor' : 'code comments' }}) ·
        <button type="button" class="link" @click="pick(group.key, group.key)">Reset</button>
      </p>
      <template v-for="item in group.items" :key="item.artifact.id">
        <h5>{{ item.artifact.title }} v{{ item.version }}</h5>
        <div v-for="answer in item.answers" :key="answer.name" class="answer">
          <span>{{ answer.label }}</span><b>{{ answer.value.slice(0, 120) }}</b>
        </div>
      </template>
      <div v-for="repo in group.repos" :key="repo.name" class="answer">
        <span>{{ repo.name }}</span><b>{{ repo.comments }} line comment{{ repo.comments === 1 ? '' : 's' }}</b>
      </div>
      <div v-if="heldFor(group.to).length > 0" class="held">
        <div v-for="message in heldFor(group.to)" :key="message.id" class="held-line">
          <HeldRow :message="message" compact />
          <button type="button" class="link" :aria-label="`Cancel held message ${message.id}`" @click="cancel(message.id)">Cancel</button>
        </div>
        <div class="acts small"><button type="button" class="link" @click="sendNow(group.to)">{{ sendNowLabel(group.to) }}</button></div>
      </div>
    </section>
    <section v-for="id in heldOnly" :key="`held-${id}`" class="group" :data-held="id">
      <div class="to"><b>{{ agents.nameOf(id) }}</b><span class="tag">Held</span></div>
      <div v-for="message in heldFor(id)" :key="message.id" class="held-line">
        <HeldRow :message="message" compact />
        <button type="button" class="link" :aria-label="`Cancel held message ${message.id}`" @click="cancel(message.id)">Cancel</button>
      </div>
      <div class="acts small"><button type="button" class="link" @click="sendNow(id)">{{ sendNowLabel(id) }}</button></div>
    </section>
    <p v-if="groups.length === 0" class="hint">Nothing new to send. A note goes to {{ recipient.agent?.name }}.</p>
    <div class="note">
      <textarea ref="noteField" v-model="overall" :class="{ dictating: dictation.live.value }" aria-label="Overall note" placeholder="Anything else…" />
      <MicButton @partial="dictation.partial" @piece="dictation.piece" @heard="dictation.heard" />
    </div>
    <div class="acts">
      <button type="button" @click="ui.sendOpen = false">Close</button>
      <button class="primary" type="button" :disabled="!canSend" @click="send">Send</button>
    </div>
  </ResponsivePanel>
</template>

<style scoped>
h4 {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
}
.group {
  margin-top: 10px;
  padding: 8px 10px;
  border: 1px solid var(--line);
  border-radius: 10px;
}
.group.skipped {
  opacity: 0.55;
}
.to {
  display: flex;
  align-items: center;
  gap: 8px;
}
.to small {
  color: var(--muted);
  font-size: 12px;
}
.tag {
  color: var(--mod);
  font-size: 11px;
  font-weight: 600;
  text-transform: uppercase;
}
.changed {
  margin: 6px 0 0;
  color: var(--muted);
  font-size: 12px;
}
h5 {
  margin: 8px 0 2px;
  font-size: 12.5px;
  font-weight: 500;
  color: var(--muted);
}
.answer {
  display: grid;
  gap: 1px;
  padding: 3px 0;
  font-size: 13px;
  overflow-wrap: anywhere;
}
.answer span {
  color: var(--muted);
}
.answer b {
  font-weight: 500;
}
.held {
  display: grid;
  gap: 6px;
  margin-top: 8px;
}
.held-line {
  display: grid;
  gap: 8px;
  margin-top: 6px;
}
.held-line {
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: baseline;
  padding: 4px 0 4px 10px;
  border-left: 2px dashed var(--line);
}
.link {
  padding: 0;
  border: 0;
  background: none;
  color: var(--accent);
  font-size: 12px;
}
.hint {
  margin: 8px 0 0;
  font-size: 13px;
  color: var(--muted);
}
.note {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin-top: 12px;
}
.note :deep(.mic-wrap) {
  margin-top: 10px;
}
textarea {
  flex: 1;
  min-width: 0;
  width: 100%;
  min-height: 70px;
  padding: 6px 8px;
  border: 0;
  border-radius: 8px;
  background: var(--bg);
  color: inherit;
  font: inherit;
  resize: vertical;
}
/* Muted while Whisper's live preview is in the box, until it is final. */
textarea.dictating {
  color: var(--muted);
}
.acts {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 10px;
}
.acts.small {
  justify-content: flex-start;
  flex-wrap: wrap;
  gap: 12px;
  margin-top: 0;
}
.acts:not(.small) button {
  height: 32px;
  padding: 0 12px;
  border: 0;
  border-radius: 9px;
  background: var(--surface-2);
  font-size: 13px;
  font-weight: 500;
}
.acts .primary {
  background: var(--accent) !important;
  color: var(--on-accent);
}
.acts .primary:disabled {
  opacity: 0.45;
}
</style>
