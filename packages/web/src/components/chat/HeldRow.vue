<script setup lang="ts">
import type { HeldMessage } from '@drums/protocol';
import { computed } from 'vue';

/**
 * A message or Send waiting for its agent's turn to end (spec §5.2). In a thread it is a dashed bubble
 * on the right; `compact` is a plain list row for the Send breakdown, whose group header already says Held.
 */
const props = defineProps<{ message: HeldMessage; compact?: boolean }>();
const text = computed(() => {
  if (props.message.text) return props.message.text;
  const count = (props.message.items?.length ?? 0) + (props.message.repos?.length ?? 0);
  return count === 1 ? 'Feedback on 1 item' : `Feedback on ${count} items`;
});
</script>

<template>
  <div class="held" :class="{ compact }" title="Held until its agent's turn ends, or until you press Send now. Lost if drums restarts.">
    <span v-if="!compact" class="tag">Held</span><span class="what">{{ text }}</span>
  </div>
</template>

<style scoped>
.held {
  display: flex;
  align-items: baseline;
  gap: 8px;
  align-self: flex-end;
  justify-self: end;
  max-width: 85%;
  padding: 6px 12px;
  border: 1px dashed var(--line);
  border-radius: 12px;
  color: var(--muted);
  font-size: 13px;
}
.compact {
  display: block;
  max-width: none;
  min-width: 0;
  padding: 0;
  border: 0;
  border-radius: 0;
  color: var(--ink);
  font-size: 12.5px;
}
.compact .what {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  overflow-wrap: anywhere;
}
.tag {
  flex: none;
  color: var(--mod);
  font-size: 11px;
  font-weight: 600;
  text-transform: uppercase;
}
.what {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: pre-line;
}
</style>
