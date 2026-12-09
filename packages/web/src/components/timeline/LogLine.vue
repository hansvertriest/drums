<script setup lang="ts">
import type { DecisionPost, TaskPost } from '@drums/protocol';
import { computed } from 'vue';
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
</script>

<template>
  <div class="log-line" :class="line.tone">
    <time>{{ shortTime(post.at) }}</time>
    <span class="arrow" aria-hidden="true">{{ line.arrow }}</span>
    <span class="text">{{ line.text }}<span v-if="line.detail" class="detail"> — {{ line.detail }}</span></span>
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
.detail {
  color: var(--muted);
  white-space: pre-line;
}
.text {
  min-width: 0;
  color: var(--ink);
  overflow-wrap: anywhere;
}
</style>
