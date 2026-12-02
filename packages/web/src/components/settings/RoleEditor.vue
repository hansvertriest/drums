<script setup lang="ts">
import { useRolePrompts } from '../../stores/role-prompts';
import { useUi } from '../../stores/ui';
import RoleVersions from './RoleVersions.vue';

const prompts = useRolePrompts();
const ui = useUi();

const run = (action: () => Promise<void>) => void action().catch(ui.report);
const reset = () => {
  if (window.confirm(`Go back to the built-in approach for the ${prompts.current?.name}? Saved versions stay in the list.`)) run(prompts.reset);
};
</script>

<template>
  <div v-if="prompts.current" class="editor">
    <header>
      <h2>{{ prompts.current.name }}</h2>
      <span class="version">{{ prompts.current.version === 0 ? 'built-in' : `v${prompts.current.version}` }}</span>
    </header>
    <p class="note">Applies to agents started from now on.</p>

    <template v-if="prompts.viewing">
      <div class="viewing">
        <span>Version {{ prompts.viewing.version }}, read-only</span>
        <button type="button" class="action-button" @click="prompts.stopViewing()">Back to editing</button>
        <button type="button" class="action-button primary" :disabled="prompts.busy" @click="run(prompts.restore)">Restore</button>
      </div>
      <textarea class="approach" :value="prompts.viewing.approach" readonly aria-label="Saved approach" />
    </template>
    <textarea v-else v-model="prompts.draft" class="approach" spellcheck="false" aria-label="Approach" />

    <div v-if="!prompts.viewing" class="actions">
      <button type="button" class="action-button" :disabled="prompts.busy || prompts.current.version === 0" @click="reset">Reset to built-in</button>
      <button type="button" class="action-button primary" :disabled="prompts.busy || !prompts.dirty || !prompts.draft.trim()" @click="run(prompts.save)">Save</button>
    </div>

    <RoleVersions />

    <details class="shared">
      <summary>Shared by every role</summary>
      <pre>{{ prompts.current.shared }}</pre>
    </details>
  </div>
</template>

<style scoped>
.editor {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}
header {
  display: flex;
  align-items: baseline;
  gap: 10px;
}
h2 {
  margin: 0;
  font-size: 17px;
}
.version,
.note {
  color: var(--muted);
  font-size: 12px;
}
.note {
  margin: -6px 0 0;
}
.approach {
  min-height: 360px;
  padding: 10px 12px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--bg);
  color: var(--ink);
  font-family: var(--mono);
  font-size: 12.5px;
  line-height: 1.5;
  resize: vertical;
}
.approach[readonly] {
  background: var(--surface-2);
}
.actions,
.viewing {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}
.viewing span {
  margin-right: auto;
  color: var(--muted);
  font-size: 12px;
}
.shared summary {
  cursor: pointer;
  color: var(--muted);
  font-size: 13px;
}
.shared pre {
  max-height: 360px;
  overflow: auto;
  padding: 10px 12px;
  border-radius: 10px;
  background: var(--surface-2);
  font-family: var(--mono);
  font-size: 12px;
  white-space: pre-wrap;
}
</style>
