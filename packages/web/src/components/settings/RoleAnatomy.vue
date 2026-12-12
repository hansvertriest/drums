<script setup lang="ts">
import type { PromptAnatomy, PromptPart, PromptPartItem, PromptPartWhere } from '@drums/protocol';
import { ref, watch } from 'vue';
import { api } from '../../api/client';
import { useUi } from '../../stores/ui';

/**
 * Everything an agent of the role gets, in the order it gets it, as collapsible blocks. The approach
 * block holds the editor (the `approach` slot); every other block is read-only, with where it is defined.
 */
const props = defineProps<{ role: string; version: number }>();

const ui = useUi();
const anatomy = ref<PromptAnatomy>();
/** Preview for a repo with tags or a design: only then are the model rules sent. */
const modelAware = ref(true);
/** Open blocks and items, by id. The approach starts open. */
const open = ref(new Set<string>(['approach']));

const WHERE: Record<PromptPartWhere, string> = { prompt: 'prompt', 'every-turn': 'every message', 'end-of-turn': 'end of turn', 'on-event': 'on event' };

const toggle = (id: string) => {
  const next = new Set(open.value);
  if (!next.delete(id)) next.add(id);
  open.value = next;
};

const load = () =>
  void api
    .roleAnatomy(props.role, modelAware.value)
    .then((loaded) => {
      if (loaded.role === props.role) anatomy.value = loaded;
    })
    .catch(ui.report);

watch(() => [props.role, props.version, modelAware.value], load, { immediate: true });
watch(
  () => props.role,
  () => {
    open.value = new Set(['approach']);
  },
);

const tokens = (block: PromptPart | PromptPartItem) => (block.approxTokens > 0 ? `~${block.approxTokens.toLocaleString('en')} tokens` : '');
</script>

<template>
  <section class="anatomy" aria-label="What this agent gets">
    <div class="bar">
      <span class="lead">What this agent gets, in order<template v-if="anatomy"> · ~{{ anatomy.approxTokens.toLocaleString('en') }} tokens of fixed text</template></span>
      <span class="preview" role="group" aria-label="Preview for">
        <span class="label">Preview for</span>
        <button type="button" :aria-pressed="modelAware" @click="modelAware = true">repo with tags</button>
        <button type="button" :aria-pressed="!modelAware" @click="modelAware = false">repo without</button>
      </span>
    </div>

    <template v-if="anatomy">
      <article v-for="(part, index) in anatomy.parts" :key="part.id" class="block" :class="[part.kind, { dim: !part.sent, open: open.has(part.id) }]" :data-part="part.id">
        <button type="button" class="head" :aria-expanded="open.has(part.id)" @click="toggle(part.id)">
          <span class="tag" :class="part.kind">{{ part.kind }}</span>
          <b>{{ index + 1 }} · {{ part.title }}</b>
          <span class="where">{{ WHERE[part.where] }}</span>
          <span class="size">{{ tokens(part) }}</span>
        </button>
        <p class="when">{{ part.sent ? part.when : 'Not sent: this repo has no tags and no design.' }}</p>
        <div v-if="open.has(part.id)" class="body">
          <slot v-if="part.id === 'approach'" name="approach" />
          <template v-else>
            <p v-if="part.description" class="description">{{ part.description }}</p>
            <pre v-if="part.text">{{ part.text }}</pre>
            <ul v-if="part.items" class="items">
              <li v-for="item in part.items" :key="item.id" :class="{ dim: !item.sent }" :data-item="item.id">
                <button type="button" class="item-head" :aria-expanded="open.has(item.id)" :disabled="!item.text && !item.description" @click="toggle(item.id)">
                  <b>{{ item.title }}</b>
                  <span class="item-when">{{ item.when }}</span>
                  <span class="size">{{ tokens(item) }}</span>
                </button>
                <div v-if="open.has(item.id)" class="item-body">
                  <p v-if="item.description" class="description">{{ item.description }}</p>
                  <pre v-if="item.text">{{ item.text }}</pre>
                  <p class="source">{{ item.source }}</p>
                </div>
              </li>
            </ul>
          </template>
          <p class="source">{{ part.source }}</p>
        </div>
      </article>
    </template>
  </section>
</template>

<style scoped>
.anatomy {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.lead,
.label,
.where,
.size,
.source,
.item-when {
  color: var(--muted);
  font-size: 12px;
}
.preview {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-left: auto;
}
.preview button {
  min-height: 44px;
  padding: 0 12px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--surface);
  color: var(--ink);
  font: inherit;
  font-size: 13px;
}
.preview button[aria-pressed='true'] {
  border-color: var(--accent);
  background: var(--accent-soft);
  color: var(--accent);
}
.block {
  padding: 4px 12px 8px;
  border: 1px solid var(--line);
  border-left-width: 4px;
  border-radius: 10px;
}
.block.editable {
  border-left-color: var(--add);
}
.block.locked,
.block.protocol {
  border-left-color: var(--muted);
}
.block.automatic {
  border-left-color: var(--mod);
}
.dim {
  opacity: 0.5;
}
.head,
.item-head {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-height: 44px;
  padding: 0;
  border: 0;
  background: none;
  color: var(--ink);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.head b {
  font-size: 14px;
}
.where {
  margin-left: auto;
}
.tag {
  padding: 2px 8px;
  border: 1px solid var(--line);
  border-radius: 99px;
  font-size: 11px;
  white-space: nowrap;
}
.tag.editable {
  border-color: var(--add);
  color: var(--add);
}
.tag.locked {
  color: var(--muted);
}
.tag.automatic {
  border-color: var(--mod);
  color: var(--mod);
}
.tag.protocol {
  border-style: dashed;
  color: var(--muted);
}
.when {
  margin: -6px 0 4px;
  color: var(--mod);
  font-size: 12px;
}
.body {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.description {
  margin: 0;
  font-size: 13px;
}
pre {
  max-height: 360px;
  margin: 0;
  overflow: auto;
  padding: 8px 10px;
  border-radius: 8px;
  background: var(--surface-2);
  font-family: var(--mono);
  font-size: 12px;
  line-height: 1.5;
  white-space: pre-wrap;
}
.source {
  margin: 0;
  font-family: var(--mono);
  word-break: break-all;
}
.items {
  margin: 0;
  padding: 0;
  list-style: none;
}
.items li {
  border-top: 1px solid var(--line);
}
.item-head {
  flex-wrap: wrap;
  column-gap: 10px;
  row-gap: 0;
  padding: 6px 0;
}
.item-head:disabled {
  cursor: default;
}
.item-head .size {
  margin-left: auto;
}
.item-body {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-bottom: 8px;
}
</style>
