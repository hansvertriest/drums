<script setup lang="ts">
import { onBeforeUnmount, onMounted } from 'vue';
import AddAgent from './components/dialogs/AddAgent.vue';
import NewWorkspace from './components/dialogs/NewWorkspace.vue';
import AppHeader from './components/header/AppHeader.vue';
import SendBreakdown from './components/header/SendBreakdown.vue';
import ConnectionLost from './components/layout/ConnectionLost.vue';
import EmptyState from './components/layout/EmptyState.vue';
import SideSheet from './components/layout/SideSheet.vue';
import WorkspaceDetails from './components/layout/WorkspaceDetails.vue';
import WorkspaceStrip from './components/layout/WorkspaceStrip.vue';
import TalkingPill from './components/chat/TalkingPill.vue';
import StatusRail from './components/timeline/StatusRail.vue';
import Timeline from './components/timeline/Timeline.vue';
import SettingsPage from './components/settings/SettingsPage.vue';
import MissionControl from './components/hub/MissionControl.vue';
import SessionView from './components/hub/SessionView.vue';
import TabBar from './components/hub/TabBar.vue';
import { useEscStack } from './composables/useEscStack';
import { useHistoryBack } from './composables/useHistoryBack';
import { useKeyboardViewport } from './composables/useKeyboardViewport';
import { useMarkSeenOnOpen } from './composables/useMarkSeenOnOpen';
import { useArtifacts } from './stores/artifacts';
import { parseHash, useHubTabs } from './stores/hub-tabs';
import { DISCARD, useRolePrompts } from './stores/role-prompts';
import { useSheet } from './stores/sheet';
import { useSpeech } from './stores/speech';
import { useStrategies } from './stores/strategies';
import { SETTINGS_HASH, isSettingsHash, settingsSectionOf, useUi } from './stores/ui';
import { useWorkspaces } from './stores/workspaces';

const workspaces = useWorkspaces();
const ui = useUi();
const rolePrompts = useRolePrompts();
const strategies = useStrategies();
const sheet = useSheet();
const artifacts = useArtifacts();
const hubTabs = useHubTabs();
useKeyboardViewport();
useEscStack();
useHistoryBack();
useMarkSeenOnOpen();

/**
 * Tab 1 follows the hash: `#/` Mission Control, `#/settings/roles` or a workspace's `#/w/<id>` (with `/a/<artifact>`). A session tab's
 * `#/s/<id>` leaves it as it was, underneath; `hub-tabs` follows that one.
 */
const onHash = () => {
  const route = parseHash(window.location.hash);
  if (route.kind === 'session') return;
  const settings = isSettingsHash(window.location.hash);
  const section = settingsSectionOf(window.location.hash);
  // Leaving a section with unsaved edits, to another section or out of Settings, asks first.
  const leaving = ui.page === 'settings' && (!settings || section !== ui.settingsSection);
  const unsaved = ui.settingsSection === 'roles' ? rolePrompts.dirty : strategies.dirty;
  if (leaving && unsaved && !window.confirm(DISCARD)) {
    window.location.hash = ui.settingsSection === 'roles' ? SETTINGS_HASH : '#/settings/strategies';
    return;
  }
  ui.page = settings ? 'settings' : route.kind === 'mission-control' && route.workspace ? 'workspace' : 'mission';
  if (settings) ui.settingsSection = section;
  if (route.kind !== 'mission-control' || !route.workspace) return;
  const { workspace, artifact } = route;
  const opening = workspace === workspaces.currentId ? Promise.resolve() : workspaces.open(workspace);
  void opening
    .then(() => {
      if (artifact && artifacts.shown.some((a) => a.id === artifact)) artifacts.open(artifact);
    })
    .catch(ui.report);
};

/** A phone drops the connection of an app in the background: coming back is not an outage. */
const onVisible = () => {
  if (document.visibilityState === 'visible') checkSpeech();
  if (document.visibilityState === 'visible' && ui.offline) void workspaces.boot().catch(ui.report);
};

/** The Whisper server may have come up or gone away while the app was elsewhere. */
const speech = useSpeech();
const checkSpeech = () => void speech.check();

onMounted(() => {
  checkSpeech();
  speech.watch(true);
  window.addEventListener('focus', checkSpeech);
  window.addEventListener('hashchange', onHash);
  document.addEventListener('visibilitychange', onVisible);
});
onBeforeUnmount(() => {
  speech.watch(false);
  window.removeEventListener('focus', checkSpeech);
  window.removeEventListener('hashchange', onHash);
  document.removeEventListener('visibilitychange', onVisible);
});
</script>

<template>
  <div class="app" :style="ui.keyboardHeight === undefined ? undefined : { height: `${ui.keyboardHeight}px` }">
    <TabBar />
    <SessionView v-if="hubTabs.activeSession" :key="hubTabs.activeSession.id" :session="hubTabs.activeSession" />
    <!-- Tab 1, today's app. Kept mounted under a session tab, so it keeps its scroll, open node and unsaved edits. -->
    <div v-show="!hubTabs.activeSession" class="mission">
      <WorkspaceStrip />
      <SettingsPage v-if="ui.page === 'settings'" />
      <MissionControl v-else-if="ui.page === 'mission'" />
      <template v-else>
        <AppHeader />
        <div class="body" :class="{ 'with-view': sheet.isOpen && !ui.booting && workspaces.current, expanded: sheet.expanded && sheet.isOpen, 'map-on-top': sheet.top?.kind === 'map' }">
          <main v-if="ui.booting" class="centre" aria-busy="true"><div class="skeleton"><i /><i /><i /></div></main>
          <main v-else-if="!workspaces.current" class="centre">
            <EmptyState logo title="No workspace yet" text="Open one with a name, and tell the agents what to do.">
              <button type="button" class="action-button primary" @click="ui.newWorkspaceOpen = true">New workspace</button>
            </EmptyState>
          </main>
          <template v-else>
            <main class="centre">
              <!-- ⤢: the rail stands in; the timeline stays mounted so it keeps its scroll and open node. -->
              <StatusRail v-if="sheet.expanded && sheet.isOpen" />
              <Timeline v-show="!(sheet.expanded && sheet.isOpen)" />
            </main>
            <SideSheet />
          </template>
        </div>
      </template>
    </div>
    <WorkspaceDetails v-if="ui.detailsOpen && workspaces.current" />
    <SendBreakdown v-if="ui.sendOpen && workspaces.current" />
    <NewWorkspace v-if="ui.newWorkspaceOpen" />
    <AddAgent v-if="ui.addAgentOpen" />
    <ConnectionLost v-if="ui.offline" />
    <TalkingPill />
    <div v-if="ui.error" class="toast" role="alert">
      <span>{{ ui.error }}</span>
      <button type="button" aria-label="Dismiss" @click="ui.error = undefined">×</button>
    </div>
  </div>
</template>

<style scoped>
.app {
  position: relative;
  height: 100dvh;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
/* Below the tab bar: the strip lies over it as it lay over the whole page. */
.mission {
  position: relative;
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.body {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  margin-left: 56px;
}
/* An open artifact takes half; the timeline keeps the rest. */
.body.with-view {
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
}
/* ⤢: the sheet takes the page; the timeline is a rail of status dots. */
.body.with-view.expanded {
  grid-template-columns: 44px minmax(0, 1fr);
}
.centre {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}
.centre > * {
  flex: 1;
}
.skeleton {
  display: grid;
  gap: 10px;
  padding: 18px 16px;
}
.skeleton i {
  height: 12px;
  border-radius: 6px;
  background: var(--surface-2);
  animation: pulse 1.2s ease-in-out infinite;
}
.skeleton i:first-child {
  width: 50%;
}
.skeleton i:last-child {
  width: 80%;
}
@keyframes pulse {
  50% {
    opacity: 0.25;
  }
}
@media (prefers-reduced-motion: reduce) {
  .skeleton i {
    animation: none;
  }
}
/*
 * Phones (spec §2): no column of icons; an open artifact or the list covers the timeline until ←.
 * The map is a bottom sheet over it.
 */
@media (max-width: 900px) {
  .body,
  .body.with-view,
  .body.with-view.expanded {
    position: relative;
    grid-template-columns: minmax(0, 1fr);
    margin-left: 0;
  }
  .body.with-view:not(.map-on-top) > .centre {
    display: none;
  }
}
.toast {
  position: absolute;
  z-index: 60;
  bottom: 16px;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 12px;
  max-width: min(560px, 90%);
  padding: 8px 12px;
  border-radius: 10px;
  background: var(--ink);
  color: var(--bg);
  font-size: 13px;
  box-shadow: 0 8px 24px var(--shadow);
}
.toast button {
  border: 0;
  background: none;
  color: inherit;
  font-size: 16px;
}
</style>
