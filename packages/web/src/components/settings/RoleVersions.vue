<script setup lang="ts">
import { useRolePrompts } from '../../stores/role-prompts';
import { useUi } from '../../stores/ui';

const prompts = useRolePrompts();
const ui = useUi();
const date = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const show = (version: number) => void prompts.view(version).catch(ui.report);
</script>

<template>
  <section class="versions" aria-label="Versions">
    <h3>Versions</h3>
    <p v-if="prompts.versions.length === 0" class="none">Only the built-in one so far.</p>
    <ul v-else>
      <li v-for="entry in [...prompts.versions].reverse()" :key="entry.version">
        <button type="button" :class="{ on: prompts.viewing?.version === entry.version }" @click="show(entry.version)">
          v{{ entry.version }}<span v-if="entry.version === prompts.current?.version" class="tag">current</span>
          <span v-if="entry.source" class="source">from {{ entry.source }}</span>
          <time :datetime="entry.savedAt">{{ date(entry.savedAt) }}</time>
        </button>
      </li>
    </ul>
  </section>
</template>

<style scoped>
h3 {
  margin: 0 0 6px;
  font-size: 13px;
}
ul {
  margin: 0;
  padding: 0;
  list-style: none;
}
button {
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
button:hover,
button.on {
  background: var(--surface-2);
}
.source {
  color: var(--muted);
  font-size: 12px;
}
.tag {
  color: var(--accent);
  font-size: 11px;
}
time,
.none {
  margin-left: auto;
  color: var(--muted);
  font-size: 12px;
}
.none {
  margin: 0;
}
</style>
