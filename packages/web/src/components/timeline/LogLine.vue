<script setup lang="ts">
import type { DecisionPost, TaskPost } from '@drums/protocol';
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { renderMarkdown } from '../../markdown';
import { shortTime } from '../../time';

const props = defineProps<{ post: TaskPost | DecisionPost }>();

const EVENT: Record<TaskPost['event'], { arrow: string; verb: string }> = {
  delegated: { arrow: '→', verb: 'delegated' },
  received: { arrow: '←', verb: 'working on' },
  done: { arrow: '✓', verb: 'done' },
  failed: { arrow: '✕', verb: 'failed' },
  waiting: { arrow: '?', verb: 'asks' },
  retried: { arrow: '↻', verb: 'retried' },
  cancelled: { arrow: '–', verb: 'cancelled' },
};

const line = computed(() => {
  const post = props.post;
  if (post.kind === 'decision') return { arrow: '◆', text: `decided: ${post.decision}`, detail: post.reason, tone: 'decision' };
  const { arrow, verb } = EVENT[post.event];
  return { arrow, text: `${post.task} ${verb} · ${post.title} (${post.role})`, detail: post.event === 'delegated' || post.event === 'received' ? undefined : post.text, tone: post.event };
});

/** A result can be a whole report: rendered like the thread, clamped to about 3 lines on the spine. */
const html = computed(() => (line.value.detail ? renderMarkdown(line.value.detail) : ''));
const body = ref<HTMLElement>();
const expanded = ref(false);
const overflows = ref(false);
const measure = () => {
  const el = body.value;
  overflows.value = el !== undefined && el.scrollHeight > el.clientHeight + 1;
};
onMounted(measure);
watch(html, () => {
  expanded.value = false;
  void nextTick(measure);
});
</script>

<template>
  <div class="log-line" :class="line.tone">
    <time>{{ shortTime(post.at) }}</time>
    <span class="arrow" aria-hidden="true">{{ line.arrow }}</span>
    <span class="text">{{ line.text }}</span>
    <template v-if="html">
      <div ref="body" class="detail md" :class="{ clamped: !expanded }" v-html="html" />
      <button v-if="overflows || expanded" type="button" class="more" :aria-expanded="expanded" @click="expanded = !expanded">{{ expanded ? 'less' : 'more' }}</button>
    </template>
  </div>
</template>

<style scoped>
.log-line {
  display: grid;
  grid-template-columns: auto 14px 1fr;
  gap: 6px;
  margin: 2px 0;
  color: var(--muted);
  font-size: 12.5px;
  line-height: 1.4;
}
.arrow {
  text-align: center;
}
.done .arrow {
  color: var(--add);
}
.failed .arrow {
  color: var(--del);
}
.waiting .arrow,
.decision .arrow {
  color: var(--accent);
}
.detail,
.more {
  grid-column: 3;
}
.detail {
  min-width: 0;
  color: var(--muted);
  font-size: 12.5px;
  line-height: 1.4;
  overflow-wrap: anywhere;
}
.detail.clamped {
  max-height: calc(3 * 1.4em);
  overflow: hidden;
  /* Headings and lists don't sit on the 1.4em grid, so the cut can show the top of a next line: fade it out. */
  mask-image: linear-gradient(to bottom, #000 calc(100% - 1.4em), transparent);
}
.detail :deep(h1),
.detail :deep(h2),
.detail :deep(h3),
.detail :deep(h4) {
  margin: 4px 0 0;
  font-size: 12.5px;
}
.more {
  justify-self: start;
  padding: 0;
  border: 0;
  background: none;
  color: var(--accent);
  font-size: 12px;
  cursor: pointer;
}
.text {
  min-width: 0;
  color: var(--ink);
  overflow-wrap: anywhere;
}
</style>
