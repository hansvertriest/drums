<script setup lang="ts">
import type { ProjectList, ShelfEntry } from '@drums/protocol';
import { computed, onMounted, ref } from 'vue';
import { api } from '../../api/client';
import { workspaceName } from '../../composables/useWorkspaceSummary';
import { useWorkspaceLaunch } from '../../composables/useWorkspaceLaunch';
import { formatUsd } from '../../format';
import { useHubTabs } from '../../stores/hub-tabs';
import { useNews } from '../../stores/news';
import { useReviewShelf } from '../../stores/review-shelf';
import { useUi } from '../../stores/ui';
import { useWorkspaces } from '../../stores/workspaces';
import { timeAgo } from '../../time';
import AppLogo from '../layout/AppLogo.vue';
import StatusDot from '../shared/StatusDot.vue';

/**
 * Tab 1 at `#/`: start a workspace from one line, see what waits for your eyes across all workspaces, and every
 * workspace and closed session one click away.
 */
const workspaces = useWorkspaces();
const shelf = useReviewShelf();
const hubTabs = useHubTabs();
const news = useNews();
const ui = useUi();
const { launch, launching } = useWorkspaceLaunch();

/** The repo the last launch used, preselected next time. */
const LAST_REPO_KEY = 'drums.launch.repo';
const goal = ref('');
const repo = ref('');
const projects = ref<ProjectList>([]);
const launchError = ref<string>();

onMounted(() => {
  void api
    .projects()
    .then((list) => {
      projects.value = list;
      const last = localStorage.getItem(LAST_REPO_KEY);
      if (last && list.some((project) => project.name === last)) repo.value = last;
    })
    .catch(() => undefined);
});

const start = async () => {
  const text = goal.value.trim();
  if (!text || launching.value) return;
  launchError.value = undefined;
  const project = projects.value.find((p) => p.name === repo.value);
  const result = await launch({ goal: text, repos: project ? [{ name: project.name, base: project.base }] : [] });
  if (result.id) {
    localStorage.setItem(LAST_REPO_KEY, repo.value);
    goal.value = '';
    hubTabs.openWorkspace(result.id);
    // Made, but it didn't begin: the workspace is on screen now, so the toast says why.
    if (result.error) ui.report(result.error);
  } else if (result.error) launchError.value = result.error.message;
};

const openEntry = (entry: ShelfEntry) => hubTabs.openWorkspace(entry.workspace, entry.artifact);
const markSeen = (entry: ShelfEntry) => void shelf.markSeen(entry.workspace, entry.artifact, entry.version).catch(ui.report);
const authorOf = (entry: ShelfEntry) => entry.byName ?? entry.byRole ?? entry.by;

const active = computed(() => workspaces.workspaces.filter((workspace) => !workspace.archived).reverse());
const elsewhere = computed(() => workspaces.workspaces.some((workspace) => news.hasNews(workspace)));
const shortFolder = (folder: string) => folder.split('/').filter(Boolean).slice(-2).join('/');
const reopen = (id: string) => void hubTabs.reopen(id).catch(ui.report);
</script>

<template>
  <header class="mc-header">
    <button class="menu phone-only" type="button" aria-label="Workspaces" :aria-expanded="ui.drawerOpen" @click="ui.drawerOpen = !ui.drawerOpen">
      <AppLogo />
      <b v-if="elsewhere" class="news" title="New in a workspace" />
    </button>
    <div class="heading">
      <strong>Mission Control</strong>
      <small>{{ active.length }} workspace{{ active.length === 1 ? '' : 's' }} · {{ shelf.entries.length }} waiting for review</small>
    </div>
  </header>
  <main class="mission-control">
    <div class="column">
      <section class="launch" aria-label="Quick launch">
        <form @submit.prevent="start">
          <input v-model="goal" class="goal" aria-label="Goal" placeholder="What should the agents do?" :disabled="launching" />
          <select v-model="repo" aria-label="Repo">
            <option value="">No repo</option>
            <option v-for="project in projects" :key="project.name" :value="project.name">{{ project.name }}</option>
          </select>
          <button type="submit" class="action-button primary" :disabled="!goal.trim() || launching">{{ launching ? 'Launching…' : 'Launch' }}</button>
        </form>
        <p v-if="launchError" class="error" role="alert">{{ launchError }}</p>
      </section>

      <section class="shelf" aria-labelledby="shelf-title">
        <h2 id="shelf-title">Review shelf <span v-if="shelf.entries.length" class="count">{{ shelf.entries.length }}</span></h2>
        <p v-if="shelf.entries.length === 0" class="empty">Nothing waiting for review</p>
        <ul v-else>
          <li v-for="entry in shelf.entries" :key="`${entry.workspace}/${entry.artifact}`" class="entry">
            <button type="button" class="open" @click="openEntry(entry)">
              <span class="top"><b class="waiting" aria-hidden="true" /><strong>{{ entry.title }}</strong><span class="version">v{{ entry.version }}</span></span>
              <small>{{ entry.workspaceName }} · {{ authorOf(entry) }} · {{ timeAgo(entry.at) }}</small>
              <span v-if="entry.note" class="note">{{ entry.note }}</span>
            </button>
            <button type="button" class="seen icon-button" :aria-label="`Mark ${entry.title} seen`" title="Mark seen" @click="markSeen(entry)">✓</button>
          </li>
        </ul>
      </section>

      <section class="workspaces" aria-labelledby="workspaces-title">
        <h2 id="workspaces-title">Workspaces</h2>
        <div v-if="ui.booting" class="skeleton" aria-busy="true"><i /><i /></div>
        <p v-else-if="active.length === 0" class="empty">
          No workspace yet. Launch one above, or <button type="button" class="link" @click="ui.newWorkspaceOpen = true">open the New workspace dialog</button>.
        </p>
        <ul v-else>
          <li v-for="workspace in active" :key="workspace.id">
            <button type="button" class="row" @click="hubTabs.openWorkspace(workspace.id)">
              <StatusDot :status="workspace.status" />
              <span class="text">
                <strong>{{ workspaceName(workspace) }}</strong>
                <small v-if="workspace.title && workspace.goal">{{ workspace.goal }}</small>
              </span>
              <span v-if="workspace.needsYou" class="needs" :title="`${workspace.needsYou} waiting on you`">{{ workspace.needsYou }} needs you</span>
              <span v-if="workspace.costUsd !== undefined" class="cost">{{ formatUsd(workspace.costUsd) }}</span>
              <b v-if="shelf.countIn(workspace.id) > 0" class="waiting" :title="`${shelf.countIn(workspace.id)} waiting for review`" />
            </button>
          </li>
        </ul>
        <template v-if="hubTabs.recent.length > 0">
          <h3>Recent sessions</h3>
          <ul>
            <li v-for="session in hubTabs.recent" :key="session.id">
              <button type="button" class="row session" @click="reopen(session.id)">
                <span class="text">
                  <strong>{{ session.title }}</strong>
                  <small>{{ shortFolder(session.folder) }} · {{ timeAgo(session.lastActiveAt) }}</small>
                </span>
                <span class="reopen">Reopen</span>
              </button>
            </li>
          </ul>
        </template>
      </section>
    </div>
  </main>
</template>

<style scoped>
.mc-header {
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
.heading {
  flex: 1;
  min-width: 0;
  display: grid;
}
.heading strong {
  font-weight: 600;
  line-height: 1.25;
}
small {
  display: block;
  overflow: hidden;
  color: var(--muted);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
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
.menu .news {
  position: absolute;
  top: 3px;
  left: 2px;
  width: 9px;
  height: 9px;
  border: 2px solid var(--surface);
  border-radius: 50%;
  background: var(--accent);
}
.mission-control {
  flex: 1;
  min-height: 0;
  margin-left: 56px;
  overflow: auto;
}
.column {
  display: grid;
  gap: 28px;
  max-width: 880px;
  margin: 0 auto;
  padding: 24px 20px 40px;
}
h2 {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 0 10px;
  font-size: 13px;
  font-weight: 600;
  color: var(--muted);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}
h3 {
  margin: 18px 0 8px;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--muted);
}
.count {
  min-width: 18px;
  padding: 0 6px;
  border-radius: 9px;
  background: var(--accent-soft);
  color: var(--accent);
  font-size: 11.5px;
  text-align: center;
}
ul {
  display: grid;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.link {
  padding: 0;
  border: 0;
  background: none;
  color: var(--accent);
}
.empty {
  margin: 0;
  padding: 14px;
  border: 1px dashed var(--line);
  border-radius: 10px;
  color: var(--muted);
  font-size: 13px;
  text-align: center;
}

/* Quick launch: one line, the goal taking what is left. */
.launch form {
  display: flex;
  gap: 8px;
  padding: 8px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--surface);
}
.launch form:focus-within {
  border-color: var(--accent);
}
.goal {
  flex: 1;
  min-width: 0;
  height: 36px;
  padding: 0 10px;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  font-size: 15px;
  outline: none;
}
.launch select {
  flex: none;
  max-width: 180px;
  height: 36px;
  padding: 0 8px;
  border: 0;
  border-radius: 8px;
  background: var(--surface-2);
  color: inherit;
  font: inherit;
  font-size: 13px;
}
.launch .action-button {
  height: 36px;
}
.error {
  margin: 8px 2px 0;
  color: var(--del);
  font-size: 13px;
}

/* The shelf: one card per version waiting. */
.entry {
  display: flex;
  align-items: flex-start;
  gap: 4px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--surface);
}
.entry:hover {
  border-color: var(--accent);
}
.entry .open {
  flex: 1;
  min-width: 0;
  display: grid;
  gap: 3px;
  padding: 10px 12px;
  border: 0;
  background: none;
  text-align: left;
}
.top {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.top strong {
  overflow: hidden;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.version {
  flex: none;
  font: 12px var(--mono);
  color: var(--muted);
}
.note {
  display: -webkit-box;
  overflow: hidden;
  font-size: 13px;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}
.seen {
  margin: 8px 8px 0 0;
}
.waiting {
  flex: none;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--accent);
}

/* Workspaces and sessions: one row each. */
.row {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  padding: 10px 12px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--surface);
  text-align: left;
}
.row:hover {
  border-color: var(--accent);
}
.row .text {
  flex: 1;
  min-width: 0;
  display: grid;
  gap: 2px;
}
.row strong {
  overflow: hidden;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.needs {
  flex: none;
  padding: 1px 8px;
  border-radius: 10px;
  background: var(--mod-bg);
  color: var(--mod);
  font-size: 12px;
  font-weight: 600;
}
.cost {
  flex: none;
  font: 12px var(--mono);
  color: var(--muted);
}
.reopen {
  flex: none;
  color: var(--accent);
  font-size: 12.5px;
}
.skeleton {
  display: grid;
  gap: 10px;
  padding: 6px 0;
}
.skeleton i {
  height: 12px;
  border-radius: 6px;
  background: var(--surface-2);
}
.skeleton i:last-child {
  width: 60%;
}

/* Phones: no column of icons; the launch bar wraps, its goal on a line of its own. */
@media (max-width: 900px) {
  .mc-header {
    box-sizing: content-box;
    gap: 6px;
    height: 50px;
    margin-left: 0;
    padding: 0 calc(8px + env(safe-area-inset-right, 0px)) 0 calc(8px + env(safe-area-inset-left, 0px));
  }
  .mission-control {
    margin-left: 0;
  }
  .column {
    gap: 22px;
    padding: 16px 12px calc(28px + env(safe-area-inset-bottom, 0px));
  }
  .launch form {
    flex-wrap: wrap;
  }
  .goal {
    flex-basis: 100%;
  }
  .launch select {
    flex: 1;
    max-width: none;
  }
}
</style>
