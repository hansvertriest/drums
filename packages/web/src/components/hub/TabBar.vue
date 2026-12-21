<script setup lang="ts">
import { ref } from 'vue';
import { sessionDot, useHubTabs } from '../../stores/hub-tabs';
import { useUi } from '../../stores/ui';
import ResponsivePanel from '../shared/ResponsivePanel.vue';
import StatusDot from '../shared/StatusDot.vue';
import NewSession from './NewSession.vue';

/** `hub-tabs` on screen: Mission Control pinned first, a tab per open session, `+` and Recent sessions. */
const hub = useHubTabs();
const ui = useUi();
const newOpen = ref(false);
const recentOpen = ref(false);

/** Mission Control's tab, while it is on top already, goes home to `#/`; otherwise back to where tab 1 was. */
const toMission = () => {
  if (hub.active === 'mission-control') window.location.hash = '#/';
  else hub.switchTo('mission-control');
};
const close = (id: string) => void hub.close(id).catch(ui.report);
const reopen = (id: string) => {
  recentOpen.value = false;
  void hub.reopen(id).catch(ui.report);
};
const when = (iso: string) => new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const shortFolder = (folder: string) => folder.split('/').filter(Boolean).slice(-2).join('/');
</script>

<template>
  <nav class="tab-bar" aria-label="Tabs">
    <div class="tabs" role="tablist">
      <button
        type="button"
        role="tab"
        class="tab mission"
        :aria-selected="hub.active === 'mission-control'"
        title="Mission Control"
        @click="toMission"
      >
        <span class="glyph" aria-hidden="true">◎</span><span class="label">Mission Control</span>
      </button>
      <div v-for="tab in hub.tabs.slice(1)" :key="tab.id" class="tab session" :class="{ on: hub.active === tab.id }">
        <button v-if="tab.kind === 'session'" type="button" role="tab" class="pick" :aria-selected="hub.active === tab.id" :title="`${tab.session.title}\n${tab.session.folder}`" @click="hub.switchTo(tab)">
          <StatusDot :status="sessionDot(tab.session)" /><span class="label">{{ tab.session.title }}</span>
        </button>
        <button type="button" class="x" :aria-label="`Close ${tab.kind === 'session' ? tab.session.title : 'tab'}`" title="Close tab" @click="close(tab.id)">×</button>
      </div>
      <button type="button" class="new-tab" aria-label="New session" title="New session" @click="newOpen = true">+</button>
    </div>
    <button
      v-if="hub.recent.length > 0"
      type="button"
      class="recent-trigger"
      data-recent-trigger
      aria-label="Recent sessions"
      title="Recent sessions"
      :aria-expanded="recentOpen"
      @click="recentOpen = !recentOpen"
    >
      Recent ▾
    </button>
    <ResponsivePanel v-if="recentOpen" label="Recent sessions" dismiss-trigger="[data-recent-trigger]" style="top: 40px; right: 8px; width: 320px" @close="recentOpen = false">
      <h4>Recent sessions</h4>
      <button v-for="session in hub.recent" :key="session.id" type="button" class="row" @click="reopen(session.id)">
        <span class="title">{{ session.title }}</span>
        <small>{{ shortFolder(session.folder) }} · {{ when(session.lastActiveAt) }}</small>
      </button>
    </ResponsivePanel>
    <NewSession v-if="newOpen" @close="newOpen = false" />
  </nav>
</template>

<style scoped>
.tab-bar {
  /* Not positioned: its panels and dialogs place themselves in the app, as the header's do. */
  flex: none;
  display: flex;
  align-items: stretch;
  gap: 4px;
  height: 36px;
  padding: 4px 8px 0;
  padding-top: max(4px, env(safe-area-inset-top, 0px));
  box-sizing: content-box;
  background: var(--surface-2);
  border-bottom: 1px solid var(--line);
}
.tabs {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: stretch;
  gap: 2px;
  overflow: auto hidden;
  scrollbar-width: none;
}
.tab {
  flex: none;
  display: flex;
  align-items: center;
  max-width: 220px;
  border-radius: 9px 9px 0 0;
  font-size: 12.5px;
  color: var(--muted);
}
.tab:hover {
  background: var(--surface);
}
.tab.mission,
.tab .pick {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  height: 100%;
  padding: 0 10px;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
}
.tab.session .pick {
  padding-right: 2px;
}
/* Mission Control stays in sight while the session tabs scroll under it. */
.tab.mission {
  position: sticky;
  left: 0;
  z-index: 1;
  border: 0;
  background: var(--surface-2);
  font-weight: 500;
}
.tab.mission[aria-selected='true'],
.tab.session.on {
  background: var(--surface);
  color: var(--ink);
}
.glyph {
  color: var(--accent);
}
.label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.x {
  flex: none;
  width: 22px;
  height: 22px;
  margin-right: 4px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: none;
  color: var(--muted);
  font-size: 15px;
  line-height: 1;
}
.x:hover {
  background: var(--surface-2);
  color: var(--ink);
}
.new-tab,
.recent-trigger {
  flex: none;
  align-self: center;
  height: 26px;
  padding: 0 8px;
  border: 0;
  border-radius: 8px;
  background: none;
  color: var(--muted);
}
.new-tab {
  width: 28px;
  padding: 0;
  font-size: 18px;
  line-height: 1;
}
.recent-trigger {
  font-size: 12px;
}
.new-tab:hover,
.recent-trigger:hover {
  background: var(--surface);
  color: var(--ink);
}
h4 {
  margin: 0 0 6px;
  color: var(--muted);
  font-size: 11.5px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
}
.row {
  display: grid;
  width: 100%;
  padding: 7px 6px;
  border: 0;
  border-radius: 8px;
  background: none;
  text-align: left;
}
.row:hover {
  background: var(--surface-2);
}
.row .title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.row small {
  color: var(--muted);
  font: 11.5px var(--mono);
}
/* Phones: the label of Mission Control gives way to its glyph, and the tabs scroll sideways. */
@media (max-width: 900px) {
  .tab.mission .label {
    display: none;
  }
  .tab {
    max-width: 160px;
  }
}
</style>
