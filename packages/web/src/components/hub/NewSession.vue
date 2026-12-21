<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useHubTabs } from '../../stores/hub-tabs';
import { useUi } from '../../stores/ui';

/** `+`: which folder the new plain session works in. The last one used comes preselected; the rest are quick picks or typed. */
const emit = defineEmits<{ close: [] }>();
const hub = useHubTabs();
const ui = useUi();
const folder = ref(hub.lastFolder ?? '');
const message = ref('');
const starting = ref(false);
const error = ref<string>();
const input = ref<HTMLInputElement>();
const picks = computed(() => hub.folders.slice(0, 8));

onMounted(() => input.value?.select());

const start = async () => {
  if (!folder.value.trim() || starting.value) return;
  starting.value = true;
  error.value = undefined;
  try {
    await hub.openNew(folder.value.trim(), message.value.trim() || undefined);
    emit('close');
  } catch (cause) {
    // A folder that doesn't exist is the usual refusal: say it here, next to the field.
    error.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    starting.value = false;
  }
};
const startFromKeys = (event: KeyboardEvent) => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    void start().catch(ui.report);
  }
};
</script>

<template>
  <div class="scrim" @click.self="emit('close')">
    <form class="modal" aria-label="New session" @submit.prevent="start" @keydown.esc.prevent="emit('close')">
      <h3>New session</h3>
      <label for="session-folder">Folder</label>
      <input id="session-folder" ref="input" v-model="folder" class="field" placeholder="/Users/you/code/project" spellcheck="false" autocomplete="off" required />
      <div v-if="picks.length > 0" class="picks" aria-label="Recent folders">
        <button v-for="pick in picks" :key="pick" type="button" class="pick" :class="{ on: pick === folder }" :title="pick" @click="folder = pick">{{ pick }}</button>
      </div>
      <label for="session-message">First message <span class="optional">optional</span></label>
      <textarea id="session-message" v-model="message" rows="2" placeholder="What should Claude do?" @keydown="startFromKeys" />
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <div class="acts">
        <button type="button" @click="emit('close')">Cancel</button>
        <button class="primary" type="submit" :disabled="!folder.trim() || starting">{{ starting ? 'Starting…' : 'Start' }}</button>
      </div>
    </form>
  </div>
</template>

<style scoped src="../dialogs/modal.css"></style>
<style scoped>
.field {
  width: 100%;
  height: 36px;
  padding: 0 10px;
  border: 0;
  border-radius: 10px;
  background: var(--bg);
  color: inherit;
  font: 13px var(--mono);
}
.picks {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 6px 0 14px;
}
.pick {
  overflow: hidden;
  padding: 5px 8px;
  border: 0;
  border-radius: 8px;
  background: none;
  color: var(--muted);
  font: 12px var(--mono);
  text-align: left;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pick:hover {
  background: var(--surface-2);
  color: var(--ink);
}
.pick.on {
  background: var(--accent-soft);
  color: var(--ink);
}
.optional {
  color: var(--muted);
  font-weight: 400;
}
.error {
  margin: 8px 0 0;
  color: var(--del);
  font-size: 12.5px;
}
</style>
