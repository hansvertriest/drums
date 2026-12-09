<script setup lang="ts">
import type { Answer } from '@drums/protocol';
import { computed, watch } from 'vue';
import { api } from '../../api/client';
import { useAnswers } from '../../stores/answers';
import { useArtifacts } from '../../stores/artifacts';
import { useUi } from '../../stores/ui';
import { useWorkspaces } from '../../stores/workspaces';
import { rendererFor } from '../../renderers';
import { useAgents } from '../../stores/agents';
import { shortTime } from '../../time';
import SheetBack from '../layout/SheetBack.vue';
import SheetControls from '../layout/SheetControls.vue';
import ChangesSwitch from './ChangesSwitch.vue';
import VersionPicker from './VersionPicker.vue';

const SAVE_DELAY_MS = 300;
const MENU_WIDTH = 300;

const workspaces = useWorkspaces();
const artifacts = useArtifacts();
const answers = useAnswers();
const ui = useUi();
const agents = useAgents();

/**
 * An artifact in the side sheet: its bar (the version with author and time, the pending count,
 * Changes, Archive, ⤢ and ✕), the change note, and the artifact.
 */
const renderer = computed(() => (artifacts.current ? rendererFor(artifacts.current.renderer) : undefined));
const frameKey = computed(() =>
  renderer.value?.ownVersions ? `${workspaces.currentId}/${artifacts.currentId}` : `${workspaces.currentId}/${artifacts.currentId}/${artifacts.viewing}`,
);

/**
 * What the frame starts with: on the latest version the answers as they stand now, so a
 * reload keeps them; on an older one what was given then. Read once per version, because
 * the frame itself holds the values after that.
 */
const startingAnswers = computed<Answer[]>(() => {
  const id = artifacts.currentId;
  const set = id ? answers.sets[id] : undefined;
  if (artifacts.isLatest && set && set.version === artifacts.viewing) return set.answers;
  return artifacts.content?.answers ?? [];
});

watch(
  () => [workspaces.currentId, artifacts.currentId, artifacts.viewing] as const,
  async ([ws, id, version]) => {
    if (!ws || !id || !version) return;
    try {
      artifacts.setContent(id, await api.version(ws, id, version));
    } catch (error) {
      ui.report(error);
    }
  },
  { immediate: true },
);

let saveTimer: ReturnType<typeof setTimeout> | undefined;

const sameAnswers = (a: Answer[], b: Answer[]) => JSON.stringify(a) === JSON.stringify(b);

const shown = computed(() => artifacts.current?.versions.find((version) => version.version === artifacts.viewing));
const pending = computed(() => (artifacts.currentId ? answers.pendingFor(artifacts.currentId).length : 0));

const toggleVersions = (event: MouseEvent) => {
  if (ui.versionsAt) {
    ui.versionsAt = undefined;
    return;
  }
  const button = (event.currentTarget as HTMLElement).getBoundingClientRect();
  ui.versionsAt = { left: Math.max(8, Math.min(button.left, window.innerWidth - MENU_WIDTH - 8)), top: button.bottom + 6 };
};

const archive = () => {
  const id = artifacts.currentId;
  if (id) void workspaces.setArtifactArchived(id, true).catch(ui.report);
};

const onAnswers = (next: Answer[]) => {
  const ws = workspaces.currentId;
  const id = artifacts.currentId;
  const version = artifacts.viewing;
  if (!ws || !id || !version || sameAnswers(next, answers.sets[id]?.version === version ? answers.sets[id].answers : [])) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => void api.saveAnswers(ws, id, version, next).catch(ui.report), SAVE_DELAY_MS);
};
</script>

<template>
  <section v-if="artifacts.current" class="view" :aria-label="artifacts.current.title">
    <header class="bar">
      <SheetBack />
      <b class="title">{{ artifacts.current.title }}</b>
      <button
        v-if="!renderer?.ownVersions && artifacts.current.versions.length > 0"
        type="button"
        class="version"
        aria-haspopup="dialog"
        :aria-expanded="ui.versionsAt !== undefined"
        data-version-trigger
        @click="toggleVersions"
      >
        v{{ artifacts.viewing }}<template v-if="shown"> · {{ agents.nameOf(shown.by) }} · {{ shortTime(shown.at) }}</template> ▾
      </button>
      <span class="actions">
        <span v-if="pending" class="pending" :title="`${pending} answers not sent yet`">{{ pending }}</span>
        <ChangesSwitch v-if="!renderer?.ownVersions" />
        <button type="button" class="action" :aria-label="`Archive ${artifacts.current.title}`" title="Archive artifact" @click="archive">Archive</button>
        <SheetControls />
      </span>
    </header>
    <p v-if="shown?.note && !renderer?.ownVersions" class="note">{{ shown.note }}</p>
    <VersionPicker v-if="!renderer?.ownVersions" />
    <div class="doc">
      <component
        :is="renderer.component"
        v-if="renderer && (renderer.ownVersions || artifacts.content)"
        :key="frameKey"
        :content="artifacts.content?.content ?? ''"
        :answers="startingAnswers"
        :read-only="!artifacts.isLatest"
        :changes="ui.showChanges"
        @answers="onAnswers"
      />
    </div>
  </section>
</template>

<style scoped>
.view {
  display: flex;
  flex-direction: column;
  min-width: 0;
  height: 100%;
  min-height: 0;
  background: var(--bg);
}
.bar {
  flex: none;
  display: flex;
  align-items: center;
  gap: 8px;
  height: 48px;
  padding: 0 8px 0 14px;
  background: var(--surface);
  white-space: nowrap;
}
.title {
  min-width: 0;
  overflow: hidden;
  font-size: 13.5px;
  text-overflow: ellipsis;
}
.note {
  flex: none;
  margin: 0;
  padding: 0 14px 8px;
  background: var(--surface);
  color: var(--muted);
  font-size: 12.5px;
}
.pending {
  min-width: 18px;
  padding: 1px 5px;
  border-radius: 9px;
  background: var(--mod-bg);
  color: var(--mod);
  font-size: 11.5px;
  font-weight: 600;
  text-align: center;
}
.version,
.action {
  flex: none;
  height: 28px;
  padding: 0 8px;
  border: 0;
  border-radius: 7px;
  background: none;
  color: var(--muted);
  font-size: 12.5px;
}
.version {
  /* On a phone the bar can't hold title, version and actions at full width: the version line gives way first. */
  flex: 0 1 auto;
  min-width: 52px;
  overflow: hidden;
  font-family: var(--mono);
  text-overflow: ellipsis;
}
.version:hover,
.action:hover {
  background: var(--surface-2);
  color: var(--ink);
}
.actions {
  flex: none;
  display: flex;
  align-items: center;
  gap: 4px;
  margin-left: auto;
}
.doc {
  flex: 1;
  min-height: 0;
  background: var(--bg);
}
</style>
