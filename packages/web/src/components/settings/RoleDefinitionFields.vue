<script setup lang="ts">
import type { CustomRoleSettings, RoleOptions } from '@drums/protocol';

/**
 * A role's name, summary, tools and flags: in the "+ New agent" form and for every role in the editor.
 * A built-in's locked tools and access are shown, checked and disabled, because it can't work without them.
 */
const props = defineProps<{ definition: CustomRoleSettings; options?: RoleOptions; disabled?: boolean; lockedTools?: readonly string[]; lockedAccess?: string }>();
const locked = (id: string) => props.lockedTools?.includes(id) ?? false;
const emit = defineEmits<{ change: [definition: CustomRoleSettings] }>();

const set = (change: Partial<CustomRoleSettings>) => emit('change', { ...props.definition, ...change });
const toggleTool = (id: string, on: boolean) => {
  const tools = props.definition.tools.filter((tool) => tool !== id);
  set({ tools: on ? [...tools, id] : tools });
};
const text = (event: Event) => (event.target as HTMLInputElement).value;
const checked = (event: Event) => (event.target as HTMLInputElement).checked;
</script>

<template>
  <fieldset class="definition" :disabled="props.disabled">
    <label>
      Name
      <input :value="definition.name" name="name" autocomplete="off" @input="set({ name: text($event) })" />
    </label>
    <label>
      Summary
      <span class="hint">What this agent does — the orchestrator and role picker read this.</span>
      <textarea :value="definition.summary" name="summary" rows="2" @input="set({ summary: text($event) })" />
    </label>
    <div class="row">
      <label>
        Access
        <span v-if="lockedAccess" class="hint">Locked: this agent can't work without it.</span>
        <select :value="definition.access ?? 'tools-only'" name="access" :disabled="!!lockedAccess" @change="set({ access: text($event) as CustomRoleSettings['access'] })">
          <option value="tools-only">Tools only</option>
          <option value="shell-and-files">Shell and files</option>
        </select>
      </label>
      <label>
        Default task kind
        <select :value="definition.defaultTaskKind ?? ''" name="defaultTaskKind" @change="set({ defaultTaskKind: (text($event) || undefined) as CustomRoleSettings['defaultTaskKind'] })">
          <option value="">None (build)</option>
          <option v-for="kind in options?.taskKinds ?? []" :key="kind" :value="kind">{{ kind }}</option>
        </select>
      </label>
    </div>
    <div class="flags">
      <label class="check">
        <input type="checkbox" :checked="definition.needsRepo ?? false" name="needsRepo" @change="set({ needsRepo: checked($event) })" />
        Needs a repo
      </label>
      <label class="check">
        <input type="checkbox" :checked="definition.handoverNeedsOk ?? false" name="handoverNeedsOk" @change="set({ handoverNeedsOk: checked($event) })" />
        A handover to it waits for my OK
      </label>
    </div>
    <div class="tools" role="group" aria-label="Tools">
      <span class="legend">Tools <span class="hint">(at least one)</span></span>
      <span v-if="lockedTools?.length" class="hint">Locked tools stay: this agent can't work without them. You can add others.</span>
      <label v-for="tool in options?.tools ?? []" :key="tool.id" class="check tool" :class="{ locked: locked(tool.id) }">
        <input
          type="checkbox"
          :checked="locked(tool.id) || definition.tools.includes(tool.id)"
          :disabled="locked(tool.id)"
          :name="`tool-${tool.id}`"
          @change="toggleTool(tool.id, checked($event))"
        />
        <span>
          <code>{{ tool.id }}</code>
          <span v-if="locked(tool.id)" class="hint">(locked)</span>
          <span class="hint">{{ tool.description }}</span>
        </span>
      </label>
    </div>
  </fieldset>
</template>

<style scoped>
.definition {
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin: 0;
  padding: 0;
  border: 0;
  font-size: 13px;
}
label,
.legend {
  display: grid;
  gap: 4px;
  color: var(--muted);
}
.row {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
  gap: 12px;
}
input:not([type='checkbox']),
select,
textarea {
  min-height: 36px;
  padding: 6px 8px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--bg);
  color: var(--ink);
  font: inherit;
}
textarea {
  resize: vertical;
}
.flags {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 20px;
}
.check {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  min-height: 44px;
  padding: 10px 4px;
  color: var(--ink);
  cursor: pointer;
}
.check input {
  flex: none;
  width: 20px;
  height: 20px;
  margin: 0;
}
.tools {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: 0 16px;
}
.tools .legend,
.tools > .hint {
  grid-column: 1 / -1;
}
.check.locked {
  cursor: default;
}
.tool > span {
  display: grid;
  gap: 2px;
}
.hint {
  color: var(--muted);
  font-size: 12px;
}
</style>
