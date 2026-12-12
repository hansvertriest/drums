<script setup lang="ts">
import type { CustomRoleSettings } from '@drums/protocol';
import { computed } from 'vue';
import { useRolePrompts } from '../../stores/role-prompts';
import { useUi } from '../../stores/ui';
import RoleDefinitionFields from './RoleDefinitionFields.vue';

const prompts = useRolePrompts();
const ui = useUi();

const ready = computed(() => {
  const role = prompts.newRole;
  return role.name.trim() !== '' && role.summary.trim() !== '' && role.approach.trim() !== '' && role.tools.length > 0;
});
const change = (definition: CustomRoleSettings) => {
  prompts.newRole = { ...definition, approach: prompts.newRole.approach };
};
const create = () => void prompts.create().catch(ui.report);
</script>

<template>
  <form class="editor" aria-label="New agent" @submit.prevent="create">
    <header>
      <h2>New agent</h2>
      <span class="note">Saved as role.json in your drums home. It is offered right away.</span>
    </header>
    <RoleDefinitionFields :definition="prompts.newRole" :options="prompts.options" :disabled="prompts.busy" @change="change" />
    <label class="approach-label">
      Approach
      <span class="hint">Who this agent is and how it works. The shared blocks below every prompt are added for you.</span>
      <textarea v-model="prompts.newRole.approach" class="approach" name="approach" spellcheck="false" />
    </label>
    <div class="actions">
      <button type="button" class="action-button" :disabled="prompts.busy" @click="prompts.cancelNew()">Cancel</button>
      <button type="submit" class="action-button primary" :disabled="prompts.busy || !ready">Create agent</button>
    </div>
  </form>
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
  flex-wrap: wrap;
  align-items: baseline;
  gap: 10px;
}
h2 {
  margin: 0;
  font-size: 17px;
}
.note,
.hint {
  color: var(--muted);
  font-size: 12px;
}
.approach-label {
  display: grid;
  gap: 4px;
  color: var(--muted);
  font-size: 13px;
}
.approach {
  min-height: 300px;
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
.actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
.action-button {
  min-height: 44px;
}
</style>
