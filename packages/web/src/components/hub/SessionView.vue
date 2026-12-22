<script setup lang="ts">
import type { OneOffSession } from '@drums/protocol';
import { computed, nextTick, ref } from 'vue';
import { formatTokens, formatUsd } from '../../format';
import { sessionDot, useHubTabs } from '../../stores/hub-tabs';
import { useUi } from '../../stores/ui';
import StatusDot from '../shared/StatusDot.vue';
import TerminalView from '../../terminal/TerminalView.vue';

/** A session tab: a thin header (title, folder, cost) around the session's terminal. */
const props = defineProps<{ session: OneOffSession }>();
const hub = useHubTabs();
const ui = useUi();

/**
 * Tokens always; dollars only once Claude Code reported some, as a lower bound (its transcript may not record every
 * call's cost). `cost` already counts `pastCost`, the earlier conversations of this session, so it is not added again.
 */
const cost = computed(() => {
  const { costUsd, inputTokens, outputTokens, cacheReadTokens, cacheCreationTokens } = props.session.cost;
  const tokens = `${formatTokens(inputTokens + outputTokens + cacheReadTokens + cacheCreationTokens)} tokens`;
  return costUsd > 0 ? `${tokens} · ≥ ${formatUsd(costUsd)}` : tokens;
});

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
    <TerminalView :session="session" />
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
