<script setup lang="ts">
import type { StrategySettings } from '@drums/protocol';
import { computed } from 'vue';
import { useStrategies } from '../../stores/strategies';
import { useUi } from '../../stores/ui';
import StrategySettingsFields from './StrategySettingsFields.vue';

const strategies = useStrategies();
const ui = useUi();

/** What the editor shows: a saved version being looked at, or the draft. */
const shown = computed(() => strategies.viewing ?? strategies.draft);
const run = (action: () => Promise<void>) => void action().catch(ui.report);

const removeOrReset = () => {
  const strategy = strategies.current;
  if (!strategy) return;
  const question = strategy.builtIn
    ? `Go back to the built-in version of ${strategies.currentVersion?.name}? Saved versions stay in the history.`
    : `Delete ${strategies.currentVersion?.name}? Workspaces that run it keep their version.`;
  if (window.confirm(question)) run(strategies.removeOrReset);
};
const setSettings = (settings: StrategySettings) => {
  if (strategies.draft) strategies.draft.settings = settings;
};
const date = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
</script>

<template>
  <div v-if="shown" class="editor">
    <header>
      <input v-if="strategies.draft && !strategies.viewing" v-model="strategies.draft.name" class="name" aria-label="Name" />
      <h2 v-else>{{ shown.name }}</h2>
      <span class="version">{{ strategies.creating ? 'new' : strategies.viewing ? `v${strategies.viewing.version}, read-only` : strategies.current?.builtIn && strategies.current.current === 0 ? 'built-in' : `v${strategies.current?.current}` }}</span>
    </header>
    <p class="note">Workspaces keep the version they started with; a new one can switch in its details.</p>

    <label class="field">
      When to use
      <input v-if="strategies.draft && !strategies.viewing" v-model="strategies.draft.whenToUse" maxlength="160" />
      <span v-else>{{ shown.whenToUse }}</span>
    </label>
    <StrategySettingsFields :settings="shown.settings" :readonly="!!strategies.viewing" @change="setSettings" />
    <textarea v-if="strategies.draft && !strategies.viewing" v-model="strategies.draft.playbook" class="playbook" spellcheck="false" aria-label="Playbook" />
    <textarea v-else class="playbook" :value="shown.playbook" readonly aria-label="Saved playbook" />

    <div v-if="strategies.viewing" class="actions">
      <button type="button" class="action-button" @click="strategies.stopViewing()">Back to editing</button>
      <button type="button" class="action-button primary" :disabled="strategies.busy" @click="run(strategies.restore)">Restore</button>
    </div>
    <div v-else class="actions">
      <button v-if="strategies.creating" type="button" class="action-button" @click="strategies.cancelNew()">Cancel</button>
      <button v-else-if="strategies.current?.builtIn" type="button" class="action-button" :disabled="strategies.busy || strategies.current.current === 0" @click="removeOrReset">Reset to built-in</button>
      <button v-else type="button" class="action-button" :disabled="strategies.busy" @click="removeOrReset">Delete</button>
      <button type="button" class="action-button primary" :disabled="strategies.busy || !strategies.dirty" @click="run(strategies.save)">Save</button>
    </div>

    <section v-if="strategies.current && !strategies.creating" class="versions" aria-label="Versions">
      <h3>Versions</h3>
      <ul>
        <li v-for="entry in [...strategies.current.versions].reverse()" :key="entry.version">
          <button type="button" :class="{ on: strategies.viewing?.version === entry.version }" @click="strategies.view(entry.version)">
            {{ entry.version === 0 ? 'built-in' : `v${entry.version}` }}<span v-if="entry.version === strategies.current.current" class="tag">current</span>
            <span v-if="entry.source" class="source">from {{ entry.source }}</span>
            <time v-if="entry.version > 0" :datetime="entry.savedAt">{{ date(entry.savedAt) }}</time>
          </button>
        </li>
      </ul>
    </section>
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
h2,
.name {
  margin: 0;
  font-size: 17px;
  font-weight: 600;
}
.name {
  flex: 1;
  padding: 2px 6px;
  border: 1px solid var(--line);
  border-radius: 6px;
  background: var(--bg);
  color: var(--ink);
}
.version,
.note {
  color: var(--muted);
  font-size: 12px;
}
.note {
  margin: -6px 0 0;
}
.field {
  display: grid;
  gap: 4px;
  color: var(--muted);
  font-size: 13px;
}
.field input {
  padding: 4px 6px;
  border: 1px solid var(--line);
  border-radius: 6px;
  background: var(--bg);
  color: var(--ink);
}
.field span {
  color: var(--ink);
}
.playbook {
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
.playbook[readonly] {
  background: var(--surface-2);
}
.actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
h3 {
  margin: 0 0 6px;
  font-size: 13px;
}
ul {
  margin: 0;
  padding: 0;
  list-style: none;
}
.versions button {
  display: flex;
  align-items: baseline;
  gap: 8px;
  width: 100%;
  padding: 5px 8px;
  border: 0;
  border-radius: 7px;
  background: none;
  text-align: left;
}
.versions button:hover,
.versions button.on {
  background: var(--surface-2);
}
.tag {
  color: var(--accent);
  font-size: 11px;
}
.source,
time {
  color: var(--muted);
  font-size: 12px;
}
time {
  margin-left: auto;
}
</style>
