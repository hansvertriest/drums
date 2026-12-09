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
 * The open artifact beside the timeline. Until the side sheet (M28) this is a plain pane with
 * its own bar: the version, Changes, Archive and ✕.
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

const latestBy = computed(() => {
  const by = artifacts.current?.versions.at(-1)?.by;
  return by ? agents.nameOf(by) : '';
});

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
      <button type="button" class="back" aria-label="Close" title="Close" @click="artifacts.close()">✕</button>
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
        v{{ artifacts.viewing }} ▾
      </button>
      <span class="by">{{ latestBy }}</span>
      <span class="actions">
        <ChangesSwitch v-if="!renderer?.ownVersions" />
        <button type="button" class="action" :aria-label="`Archive ${artifacts.current.title}`" title="Archive artifact" @click="archive">Archive</button>
      </span>
    </header>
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
  min-height: 0;
  border-left: 1px solid var(--line);
  background: var(--bg);
}
.bar {
  flex: none;
  display: flex;
  align-items: center;
  gap: 8px;
  height: 48px;
  padding: 0 12px 0 8px;
  background: var(--surface);
  white-space: nowrap;
}
.title {
  min-width: 0;
  overflow: hidden;
  font-size: 13.5px;
  text-overflow: ellipsis;
}
.by {
  color: var(--muted);
  font-size: 12px;
}
.back,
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
  font-family: var(--mono);
}
.back:hover,
.version:hover,
.action:hover {
  background: var(--surface-2);
  color: var(--ink);
}
.actions {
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
