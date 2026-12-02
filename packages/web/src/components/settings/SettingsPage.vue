<script setup lang="ts">
import type { RoleId } from '@drums/protocol';
import { onBeforeUnmount, onMounted } from 'vue';
import { DISCARD, useRolePrompts } from '../../stores/role-prompts';
import { useUi } from '../../stores/ui';
import { useWorkspaces } from '../../stores/workspaces';
import RoleEditor from './RoleEditor.vue';
import RoleList from './RoleList.vue';

const prompts = useRolePrompts();
const ui = useUi();
const workspaces = useWorkspaces();

/** Unsaved edits are lost on switching roles, so ask first. Leaving the page asks in App.vue. */
const pick = (id: RoleId) => {
  if (id !== prompts.currentId && (!prompts.dirty || window.confirm(DISCARD))) void prompts.select(id).catch(ui.report);
};
const back = () => {
  window.location.hash = workspaces.currentId ? `#/w/${workspaces.currentId}` : '#/';
};
const onUnload = (event: BeforeUnloadEvent) => {
  if (prompts.dirty) event.preventDefault();
};

onMounted(() => {
  void prompts.load().catch(ui.report);
  window.addEventListener('beforeunload', onUnload);
});
onBeforeUnmount(() => window.removeEventListener('beforeunload', onUnload));
</script>

<template>
  <main class="settings">
    <header>
      <button type="button" class="icon-button" aria-label="Back" @click="back">←</button>
      <h1>Role prompts</h1>
    </header>
    <div class="columns">
      <RoleList @pick="pick" />
      <RoleEditor />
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
