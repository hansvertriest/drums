<script setup lang="ts">
import { computed } from 'vue';
import { useWorkspaceSummary } from '../../composables/useWorkspaceSummary';
import { useAgents } from '../../stores/agents';
import { useArtifacts } from '../../stores/artifacts';
import { useMap } from '../../stores/map';
import { useNews } from '../../stores/news';
import { useSheet } from '../../stores/sheet';
import { useUi } from '../../stores/ui';
import { useWorkspaces } from '../../stores/workspaces';
import SendButton from '../layout/SendButton.vue';
import AppLogo from '../layout/AppLogo.vue';
import AutonomyPill from './AutonomyPill.vue';
import MetricsChip from './MetricsChip.vue';
import MoreMenu from './MoreMenu.vue';
import NeedsYou from './NeedsYou.vue';

/**
 * The header (spec §2): full width, the workspace's title and subline, then Needs you, Send,
 * autonomy, metrics, the branch map and all artifacts. On phones: ☰ (the workspace strip as a
 * drawer), the name, ⎇, Needs you, Send and ⋯ for the rest. Without a workspace only phones show
 * it, for ☰.
 */
const workspaces = useWorkspaces();
const agents = useAgents();
const artifacts = useArtifacts();
const map = useMap();
const sheet = useSheet();
const ui = useUi();
const news = useNews();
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
const ready = computed(() => workspaces.current !== undefined && !ui.booting);
const elsewhere = computed(() => workspaces.workspaces.some((workspace) => workspace.id !== workspaces.currentId && news.hasNews(workspace)));
const listed = computed(() => artifacts.shown.filter((artifact) => artifact.renderer !== 'branch-map').length);
</script>

<template>
  <header class="app-header" :class="{ bare: !ready }">
    <button class="menu phone-only" type="button" aria-label="Workspaces" :aria-expanded="ui.drawerOpen" @click="ui.drawerOpen = !ui.drawerOpen">
      <AppLogo />
      <b v-if="elsewhere" class="news" title="New in another workspace" />
    </button>
    <strong v-if="!ready" class="brand">drums</strong>
    <template v-else>
      <button type="button" class="title" data-details-trigger :title="workspaces.current?.goal || workspaces.current?.title" :aria-expanded="ui.detailsOpen" @click="ui.detailsOpen = !ui.detailsOpen">
        <strong>{{ name }}</strong>
        <small>{{ subline }}</small>
      </button>
      <div class="pills">
        <button type="button" class="icon-button wide" aria-label="Steps" title="Steps" :aria-pressed="ui.showSteps" @click="ui.showSteps = !ui.showSteps">
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M3 4h2M3 8h2M3 12h2M7.5 4H13M7.5 8H13M7.5 12H13" /></svg>
        </button>
        <button
          v-if="map.repos.length > 0"
          type="button"
          class="icon-button phone-only map-icon"
          aria-label="Branch map"
          title="Branch map"
          :aria-pressed="sheet.top?.kind === 'map'"
          @click="sheet.toggleMap()"
        >
          ⎇
        </button>
        <NeedsYou />
        <SendButton />
        <span class="wide"><AutonomyPill /></span>
        <span class="wide"><MetricsChip /></span>
        <button
          v-if="map.repos.length > 0"
          type="button"
          class="header-pill map wide"
          aria-label="Branch map"
          title="Branch map (m)"
          :aria-pressed="sheet.top?.kind === 'map'"
          @click="sheet.toggleMap()"
        >
          <span aria-hidden="true">⎇</span><span class="label">Map</span><b class="add">+{{ additions }}</b><b class="del">−{{ deletions }}</b>
        </button>
        <button type="button" class="header-pill wide" aria-label="All artifacts" title="All artifacts" :aria-pressed="sheet.top?.kind === 'all'" @click="sheet.toggleAll()">
          <span aria-hidden="true">▤</span><b>{{ listed }}</b>
        </button>
        <span class="phone-only"><MoreMenu /></span>
      </div>
    </template>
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
span.wide {
  display: contents;
}
.menu {
  position: relative;
  flex: none;
  width: 36px;
  height: 36px;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: 0;
  background: none;
}
.news {
  position: absolute;
  top: 3px;
  left: 2px;
  width: 9px;
  height: 9px;
  border: 2px solid var(--surface);
  border-radius: 50%;
  background: var(--accent);
}
.brand {
  flex: 1;
  overflow: hidden;
  font-weight: 600;
}
.map-icon {
  font-size: 16px;
}
/* Only phones need a header without a workspace: for ☰. */
.app-header.bare {
  display: none;
}
/* Phones (spec §2): ☰, the name, ⎇, Needs you, Send and ⋯. The rest is in ⋯. */
@media (max-width: 900px) {
  .app-header,
  .app-header.bare {
    display: flex;
    box-sizing: content-box;
    gap: 6px;
    height: 50px;
    margin-left: 0;
    /* The tab bar above takes the notch. */
    padding: 0 calc(8px + env(safe-area-inset-right, 0px)) 0 calc(8px + env(safe-area-inset-left, 0px));
  }
  .pills {
    gap: 4px;
  }
  /* As specific as `span.wide` above, so this wins on phones. */
  span.wide,
  .wide {
    display: none;
  }
  .phone-only {
    display: inline-flex;
  }
}
</style>
