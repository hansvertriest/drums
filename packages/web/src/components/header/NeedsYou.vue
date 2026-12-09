<script setup lang="ts">
import { computed, ref } from 'vue';
import { useInboxNavigation } from '../../composables/useInboxNavigation';
import { useSendGroups } from '../../composables/useSendGroups';
import { collectInbox, type InboxItem } from '../../orchestration/inbox';
import { useAgents } from '../../stores/agents';
import { useTasks } from '../../stores/tasks';
import { useThreads } from '../../stores/threads';
import PermissionRow from '../chat/PermissionRow.vue';
import ResponsivePanel from '../shared/ResponsivePanel.vue';

/** "Needs you" (spec §2): one inbox with a count. Gates and permission rows are answered in place. */
const agents = useAgents();
const tasks = useTasks();
const threads = useThreads();
const go = useInboxNavigation();
const { groups } = useSendGroups();
const open = ref(false);

const items = computed(() => collectInbox({ agents: agents.open, tasks: tasks.tasks, permissions: threads.permissions, posts: threads.posts, send: groups.value }));

const who = (item: InboxItem) => `${agents.nameOf(item.agent)}${item.task ? ` · ${item.task}` : ''}`;
const text = (item: InboxItem) => {
  switch (item.kind) {
    case 'gate':
      return item.request.gate?.kind === 'delegate' ? `Approve ${item.request.gate.role}: ${item.request.gate.title}` : 'Approve the plan';
    case 'permission':
      return 'Asks permission';
    case 'question':
      return item.text ?? 'Asks you something';
    case 'answers':
      return `${item.title} · ${item.count} answer${item.count === 1 ? '' : 's'} not sent`;
    case 'comments':
      return `${item.repo} · ${item.count} line comment${item.count === 1 ? '' : 's'} not sent`;
  }
};

const pick = (item: InboxItem) => {
  open.value = false;
  void go(item);
};
</script>

<template>
  <button type="button" class="header-pill needs" data-needs-trigger :class="{ on: items.length > 0 }" :aria-expanded="open" aria-label="Needs you" title="Needs you" @click="open = !open">
    <span aria-hidden="true">◉</span><span class="label">Needs you</span><b class="count">{{ items.length }}</b>
  </button>
  <ResponsivePanel v-if="open" label="Needs you" dismiss-trigger="[data-needs-trigger]" :style="{ top: '56px', right: '14px', width: '380px' }" @close="open = false">
    <h4>Needs you</h4>
    <p v-if="items.length === 0" class="hint">Nothing waits on you.</p>
    <div v-for="item in items" :key="item.key" class="item" :class="item.kind">
      <button type="button" class="go" @click="pick(item)">
        <small>{{ who(item) }}</small>
        <span class="text">{{ text(item) }}</span>
      </button>
      <PermissionRow v-if="item.kind === 'gate' || item.kind === 'permission'" :request="item.request" />
    </div>
  </ResponsivePanel>
</template>

<style scoped>
.needs.on {
  border-color: var(--mod);
  color: var(--ink);
}
.needs.on .count {
  color: var(--mod);
}
h4 {
  margin: 0 0 6px;
  font-size: 14px;
  font-weight: 600;
}
.hint {
  margin: 0;
  color: var(--muted);
}
.item {
  display: grid;
  gap: 6px;
  padding: 6px 0;
  border-top: 1px solid var(--line);
}
.go {
  display: grid;
  gap: 1px;
  padding: 4px 6px;
  border: 0;
  border-radius: 8px;
  background: none;
  text-align: left;
  font-size: 13px;
}
.go:hover {
  background: var(--surface-2);
}
.go .text {
  display: -webkit-box;
  overflow: hidden;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  overflow-wrap: anywhere;
}
.go small {
  color: var(--muted);
  font-size: 12px;
}
</style>
