<script setup lang="ts">
import type { OneOffSession, PermissionDecision, SessionLogEntry } from '@drums/protocol';
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { formatTokens, formatUsd } from '../../format';
import { renderMarkdown } from '../../markdown';
import { sessionDot, useHubTabs } from '../../stores/hub-tabs';
import { useUi } from '../../stores/ui';
import StatusDot from '../shared/StatusDot.vue';

/** A session tab: a plain chat with one Claude Code session, replayed from its log and followed live. */
const props = defineProps<{ session: OneOffSession }>();
const hub = useHubTabs();
const ui = useUi();
const list = ref<HTMLElement>();
const text = ref('');
const sending = ref(false);
const answering = ref(false);

type Permission = Extract<SessionLogEntry, { kind: 'permission-requested' }> & { outcome?: string };
type Item =
  | { key: string; kind: 'user' | 'assistant' | 'tool' | 'stopped' | 'error' | 'notice'; entry: SessionLogEntry; text: string }
  | { key: string; kind: 'permission'; permission: Permission };

const OUTCOME: Record<string, string> = { allowed: 'Allowed', denied: 'Denied', expired: 'No longer waiting' };
const FAILED: Record<string, string> = { error: 'The turn failed.', limited: 'The usage limit was reached.', ceiling: 'The turn hit its ceiling.' };

const log = computed(() => hub.logs[props.session.id] ?? []);
/** The log as the chat shows it: a permission request carries how it was settled; a turn that ended well shows nothing. */
const items = computed<Item[]>(() => {
  const settled = new Map(log.value.flatMap((entry) => (entry.kind === 'permission-settled' ? [[entry.id, entry.outcome] as const] : [])));
  return log.value.flatMap((entry): Item[] => {
    const key = `e${entry.seq}`;
    switch (entry.kind) {
      case 'user':
      case 'assistant':
        return [{ key, kind: entry.kind, entry, text: entry.text }];
      case 'tool':
        return [{ key, kind: 'tool', entry, text: entry.summary }];
      case 'permission-requested':
        return [{ key, kind: 'permission', permission: { ...entry, outcome: settled.get(entry.id) } }];
      case 'turn-ended':
        if (entry.outcome === 'stopped') return [{ key, kind: 'stopped', entry, text: 'Stopped.' }];
        if (entry.outcome === 'success') return [];
        return [{ key, kind: 'error', entry, text: [FAILED[entry.outcome], entry.error, entry.until ? `Until ${entry.until}.` : ''].filter(Boolean).join(' ') }];
      case 'error':
        return [{ key, kind: 'error', entry, text: entry.message }];
      case 'notice':
        return [{ key, kind: 'notice', entry, text: entry.text }];
      default:
        return [];
    }
  });
});

const busy = computed(() => props.session.status === 'working' || props.session.status === 'waiting-permission');
/** Allow and Deny only while the session really waits: a request the log never settled is dead otherwise. */
const live = (permission: Permission) => !permission.outcome && props.session.status === 'waiting-permission';
const canSend = computed(() => !busy.value && !sending.value && text.value.trim().length > 0);
const cost = computed(() => {
  const { costUsd, inputTokens, outputTokens, cacheReadTokens, cacheCreationTokens } = props.session.cost;
  return `${formatUsd(costUsd)} · ${formatTokens(inputTokens + outputTokens + cacheReadTokens + cacheCreationTokens)} tokens`;
});

const nearEnd = () => {
  const el = list.value;
  return !el || el.scrollHeight - el.scrollTop - el.clientHeight < 60;
};
const toEnd = () => {
  if (list.value) list.value.scrollTop = list.value.scrollHeight;
};
watch(
  () => items.value.length,
  () => {
    const follow = nearEnd();
    void nextTick(() => follow && toEnd());
  },
);

onMounted(() => {
  void hub
    .loadLog(props.session.id)
    .then(() => nextTick(toEnd))
    .catch(ui.report);
});

const send = async () => {
  if (!canSend.value) return;
  sending.value = true;
  try {
    await hub.send(props.session.id, text.value.trim());
    text.value = '';
    void nextTick(toEnd);
  } catch (error) {
    ui.report(error);
  } finally {
    sending.value = false;
  }
};
const onKey = (event: KeyboardEvent) => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    void send();
  }
};
const stop = () => void hub.interrupt(props.session.id).catch(ui.report);
const answer = async (permission: Permission, decision: PermissionDecision) => {
  if (answering.value) return;
  answering.value = true;
  try {
    await hub.answer(props.session.id, permission.id, decision);
  } catch (error) {
    ui.report(error);
  } finally {
    answering.value = false;
  }
};

// The title renames in place: Enter or leaving the field saves, Esc keeps the old one.
const renaming = ref(false);
const draftTitle = ref('');
const titleInput = ref<HTMLInputElement>();
const startRename = () => {
  draftTitle.value = props.session.title;
  renaming.value = true;
  void nextTick(() => titleInput.value?.select());
};
const saveTitle = () => {
  if (!renaming.value) return;
  renaming.value = false;
  const title = draftTitle.value.trim();
  if (title && title !== props.session.title) void hub.rename(props.session.id, title).catch(ui.report);
};
</script>

<template>
  <section class="session-view" :aria-label="session.title">
    <header class="head">
      <StatusDot :status="sessionDot(session)" />
      <input
        v-if="renaming"
        ref="titleInput"
        v-model="draftTitle"
        class="title-input"
        aria-label="Session title"
        maxlength="200"
        @keydown.enter.prevent="saveTitle"
        @keydown.esc.prevent.stop="renaming = false"
        @blur="saveTitle"
      />
      <button v-else type="button" class="title" title="Rename" @click="startRename">{{ session.title }}</button>
      <small class="meta"><span class="folder" :title="session.folder">{{ session.folder }}</span><span class="cost">{{ cost }}</span></small>
    </header>
    <div ref="list" class="log">
      <p v-if="items.length === 0" class="empty">A plain Claude Code session in <code>{{ session.folder }}</code>. Say what it should do.</p>
      <template v-for="item in items" :key="item.key">
        <div v-if="item.kind === 'user'" class="mine"><div class="user">{{ item.text }}</div></div>
        <div v-else-if="item.kind === 'assistant'" class="text md" v-html="renderMarkdown(item.text)" />
        <div v-else-if="item.kind === 'tool' && item.entry.kind === 'tool'" class="tool">
          <span>›</span><span><b>{{ item.entry.tool }}</b> {{ item.text }}</span>
        </div>
        <div v-else-if="item.kind === 'permission'" class="permission" :class="{ pending: live(item.permission) }">
          <p class="p-title">{{ item.permission.title }}</p>
          <code>{{ item.permission.detail }}</code>
          <div v-if="live(item.permission)" class="acts">
            <button type="button" :disabled="answering" @click="answer(item.permission, 'deny')">Deny</button>
            <button type="button" class="allow" :disabled="answering" @click="answer(item.permission, 'allow')">Allow</button>
          </div>
          <p v-else class="outcome">{{ OUTCOME[item.permission.outcome ?? 'expired'] }}</p>
        </div>
        <p v-else-if="item.kind === 'stopped'" class="stopped">{{ item.text }}</p>
        <p v-else-if="item.kind === 'notice'" class="stopped notice" role="status">{{ item.text }}</p>
        <p v-else-if="item.kind === 'error'" class="error" role="alert">{{ item.text }}</p>
      </template>
    </div>
    <form class="composer" @submit.prevent="send">
      <div v-if="busy" class="working">
        <span>{{ session.status === 'waiting-permission' ? 'waiting for you…' : 'working…' }}</span>
        <button type="button" class="stop" @click="stop">Stop</button>
      </div>
      <div class="box">
        <textarea v-model="text" rows="1" :placeholder="busy ? 'Working…' : 'Message'" :disabled="busy" aria-label="Message" @keydown="onKey" />
        <button class="round" type="submit" aria-label="Send" title="Send" :disabled="!canSend">
          <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 13V3M3.5 7.5 8 3l4.5 4.5" /></svg>
        </button>
      </div>
    </form>
  </section>
</template>

<style scoped>
.session-view {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: var(--surface);
}
.head {
  flex: none;
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  height: 48px;
  padding: 0 16px;
  border-bottom: 1px solid var(--line);
}
.title,
.title-input {
  flex: none;
  max-width: 40%;
  min-width: 0;
  padding: 3px 6px;
  border: 0;
  border-radius: 6px;
  background: none;
  color: var(--ink);
  font: 600 14px var(--sans);
  text-align: left;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.title:hover {
  background: var(--surface-2);
}
.title-input {
  background: var(--bg);
  outline: none;
  box-shadow: inset 0 0 0 1px var(--accent);
}
.meta {
  flex: 1;
  min-width: 0;
  display: flex;
  justify-content: flex-end;
  gap: 12px;
  color: var(--muted);
  font: 12px var(--mono);
}
.folder {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.cost {
  flex: none;
}
.log {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 16px;
  width: 100%;
  max-width: 820px;
  margin: 0 auto;
  padding: 16px;
  overflow: auto;
}
.log > * {
  flex: none;
}
.empty {
  margin: auto 0;
  color: var(--muted);
  font-size: 13px;
  text-align: center;
}
.empty code {
  font: 12px var(--mono);
}
.mine {
  align-self: flex-end;
  max-width: 88%;
}
.user {
  padding: 8px 12px;
  border-radius: 14px 14px 4px 14px;
  background: var(--accent-soft);
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}
.text {
  padding: 2px 0 2px 11px;
  border-left: 2px solid var(--line);
  overflow-wrap: anywhere;
}
.tool {
  display: flex;
  gap: 7px;
  padding-left: 4px;
  overflow: hidden;
  font: 12px var(--mono);
  color: var(--muted);
  white-space: nowrap;
  text-overflow: ellipsis;
}
.tool b {
  font-weight: 500;
  color: var(--ink);
}
.stopped {
  margin: 0;
  color: var(--muted);
  font-size: 12.5px;
}
.error {
  margin: 0;
  padding: 7px 12px;
  border-radius: 9px;
  background: var(--del-bg);
  color: var(--del);
  font-size: 12.5px;
  overflow-wrap: anywhere;
}
/* As `PermissionRow`. */
.permission {
  padding: 9px 12px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--bg);
  font-size: 13px;
  overflow-wrap: anywhere;
}
.permission.pending {
  border-color: var(--mod);
  background: var(--mod-bg);
}
.p-title {
  margin: 0 0 4px;
  font-weight: 500;
}
.permission code {
  display: block;
  max-height: 120px;
  overflow: auto;
  font: 12px var(--mono);
  color: var(--muted);
  white-space: pre-wrap;
}
.acts {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 8px;
}
.acts button {
  height: 28px;
  padding: 0 12px;
  border: 1px solid var(--stroke);
  border-radius: 8px;
  background: var(--surface);
  font-size: 12.5px;
  font-weight: 500;
}
.acts .allow {
  border-color: var(--accent);
  background: var(--accent);
  color: var(--on-accent);
}
.outcome {
  margin: 4px 0 0;
  font-size: 12px;
  color: var(--muted);
}
/* As `Composer`. */
.composer {
  flex: none;
  width: 100%;
  max-width: 820px;
  margin: 0 auto;
  padding: 6px 12px calc(12px + env(safe-area-inset-bottom, 0px));
}
.working {
  display: flex;
  min-width: 0;
  margin: 0 4px 6px;
  font: 12px var(--mono);
  color: var(--accent);
}
.working span {
  flex: 1;
}
.working .stop {
  flex: none;
  padding: 0 4px;
  border: 0;
  background: none;
  color: var(--del);
  font: 600 12px var(--sans);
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
  field-sizing: content;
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
@media (max-width: 900px) {
  .head {
    flex-wrap: wrap;
    height: auto;
    padding: 8px 12px;
    gap: 4px 10px;
  }
  .title,
  .title-input {
    max-width: calc(100% - 24px);
  }
  .meta {
    flex-basis: 100%;
    justify-content: space-between;
  }
}
</style>
