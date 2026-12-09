<script setup lang="ts">
import { computed } from 'vue';
import { useWorkspaceSummary } from '../../composables/useWorkspaceSummary';
import { useAgents } from '../../stores/agents';
import { useArtifacts } from '../../stores/artifacts';
import { useMap } from '../../stores/map';
import { useSheet } from '../../stores/sheet';
import { useUi } from '../../stores/ui';
import { useWorkspaces } from '../../stores/workspaces';
import SendButton from '../layout/SendButton.vue';
import AutonomyPill from './AutonomyPill.vue';
import MetricsChip from './MetricsChip.vue';
import NeedsYou from './NeedsYou.vue';

/**
 * The header (spec §2): full width, the workspace's title and subline, then Needs you, Send,
 * autonomy, metrics, the branch map and all artifacts.
 */
const workspaces = useWorkspaces();
const agents = useAgents();
const artifacts = useArtifacts();
const map = useMap();
const sheet = useSheet();
const ui = useUi();
const { name } = useWorkspaceSummary();

const subline = computed(() => {
  const count = agents.open.length;
  const parts = [`${count} agent${count === 1 ? '' : 's'}`];
  if (map.branch) parts.push(map.branch);
  if (map.repos.length > 0) parts.push(map.repos.map((repo) => repo.name).join(', '));
  return parts.join(' · ');
});
const additions = computed(() => map.repos.reduce((total, repo) => total + repo.additions, 0));
const deletions = computed(() => map.repos.reduce((total, repo) => total + repo.deletions, 0));
const listed = computed(() => artifacts.shown.filter((artifact) => artifact.renderer !== 'branch-map').length);
</script>

<template>
  <header class="app-header">
    <button type="button" class="title" data-details-trigger :title="workspaces.current?.goal" :aria-expanded="ui.detailsOpen" @click="ui.detailsOpen = !ui.detailsOpen">
      <strong>{{ name }}</strong>
      <small>{{ subline }}</small>
    </button>
    <div class="pills">
      <button type="button" class="icon-button" aria-label="Steps" title="Steps" :aria-pressed="ui.showSteps" @click="ui.showSteps = !ui.showSteps">
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M3 4h2M3 8h2M3 12h2M7.5 4H13M7.5 8H13M7.5 12H13" /></svg>
      </button>
      <NeedsYou />
      <SendButton />
      <AutonomyPill />
      <MetricsChip />
      <button
        v-if="map.repos.length > 0"
        type="button"
        class="header-pill map"
        aria-label="Branch map"
        title="Branch map (m)"
        :aria-pressed="sheet.top?.kind === 'map'"
        @click="sheet.toggleMap()"
      >
        <span aria-hidden="true">⎇</span><span class="label">Map</span><b class="add">+{{ additions }}</b><b class="del">−{{ deletions }}</b>
      </button>
      <button type="button" class="header-pill" aria-label="All artifacts" title="All artifacts" :aria-pressed="sheet.top?.kind === 'all'" @click="sheet.toggleAll()">
        <span aria-hidden="true">▤</span><b>{{ listed }}</b>
      </button>
    </div>
  </header>
</template>

<style scoped>
.app-header {
  container: header / inline-size;
  flex: none;
  display: flex;
  align-items: center;
  gap: 12px;
  height: 60px;
  margin-left: 56px;
  padding: 0 14px;
  border-bottom: 1px solid var(--line);
  background: var(--surface);
}
.title {
  flex: 1;
  min-width: 0;
  padding: 0;
  border: 0;
  background: none;
  text-align: left;
}
strong,
small {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
strong {
  font-weight: 600;
  line-height: 1.25;
}
small {
  color: var(--muted);
  font-size: 12px;
}
.pills {
  flex: none;
  display: flex;
  align-items: center;
  gap: 6px;
}
.header-pill[aria-pressed='true'] {
  border-color: var(--accent);
  color: var(--accent);
}
.map .add {
  color: var(--add);
}
.map .del {
  color: var(--del);
}
@container header (max-width: 900px) {
  small {
    display: none;
  }
}
/* The phone's top bar says this. */
@media (max-width: 900px) {
  .app-header {
    display: none;
  }
}
</style>
