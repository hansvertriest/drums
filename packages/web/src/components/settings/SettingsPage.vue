<script setup lang="ts">
import type { RoleId } from '@drums/protocol';
import { onBeforeUnmount, onMounted } from 'vue';
import { DISCARD, useRolePrompts } from '../../stores/role-prompts';
import { useStrategies } from '../../stores/strategies';
import { SETTINGS_HASH, STRATEGIES_HASH, useUi } from '../../stores/ui';
import { useHubTabs } from '../../stores/hub-tabs';
import RoleEditor from './RoleEditor.vue';
import NewRoleForm from './NewRoleForm.vue';
import RoleList from './RoleList.vue';
import StrategyEditor from './StrategyEditor.vue';
import StrategyList from './StrategyList.vue';

const prompts = useRolePrompts();
const strategies = useStrategies();
const ui = useUi();
const hubTabs = useHubTabs();

/** Unsaved edits are lost on switching roles, so ask first. Leaving the page asks in App.vue. */
const pick = (id: RoleId) => {
  if ((prompts.creating || id !== prompts.currentId) && (!prompts.dirty || window.confirm(DISCARD))) void prompts.select(id).catch(ui.report);
};
const newAgent = () => {
  if (!prompts.creating && (!prompts.dirty || window.confirm(DISCARD))) void prompts.startNew().catch(ui.report);
};
const pickStrategy = (id: string) => {
  if ((strategies.creating || id !== strategies.currentId) && (!strategies.dirty || window.confirm(DISCARD))) strategies.select(id);
};
const newStrategy = () => {
  if (!strategies.dirty || window.confirm(DISCARD)) strategies.startNew();
};
/** Back where Settings was opened from: Mission Control or a workspace. */
const back = () => {
  window.location.hash = hubTabs.pageRoute;
};
const onUnload = (event: BeforeUnloadEvent) => {
  if (prompts.dirty || strategies.dirty) event.preventDefault();
};

onMounted(() => {
  void prompts.load().catch(ui.report);
  void strategies.load().catch(ui.report);
  window.addEventListener('beforeunload', onUnload);
});
onBeforeUnmount(() => window.removeEventListener('beforeunload', onUnload));
</script>

<template>
  <main class="settings">
    <header>
      <button type="button" class="icon-button" aria-label="Back" @click="back">←</button>
      <h1>Settings</h1>
      <nav class="sections" role="tablist" aria-label="Section">
        <a role="tab" :href="SETTINGS_HASH" :aria-selected="ui.settingsSection === 'roles'">Role prompts</a>
        <a role="tab" :href="STRATEGIES_HASH" :aria-selected="ui.settingsSection === 'strategies'">Strategies</a>
      </nav>
    </header>
    <div v-if="ui.settingsSection === 'roles'" class="columns">
      <RoleList @pick="pick" @create="newAgent" />
      <NewRoleForm v-if="prompts.creating" />
      <RoleEditor v-else />
    </div>
    <div v-else class="columns">
      <StrategyList @pick="pickStrategy" @create="newStrategy" />
      <StrategyEditor />
    </div>
  </main>
</template>

<style scoped>
.settings {
  flex: 1;
  min-height: 0;
  overflow: auto;
  margin-left: 56px;
  padding: 16px 24px 32px;
}
header {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 16px;
}
h1 {
  margin: 0;
  font-size: 18px;
}
.sections {
  display: flex;
  gap: 2px;
  margin-left: 12px;
  padding: 2px;
  border-radius: 8px;
  background: var(--surface-2);
}
.sections a {
  padding: 3px 10px;
  border-radius: 6px;
  color: var(--muted);
  font-size: 13px;
  text-decoration: none;
}
.sections a[aria-selected='true'] {
  background: var(--surface);
  color: var(--ink);
}
.columns {
  display: grid;
  grid-template-columns: 200px minmax(0, 860px);
  gap: 24px;
}
@media (max-width: 900px) {
  .settings {
    margin-left: 0;
    padding: 12px;
  }
  .columns {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
