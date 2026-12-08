<script setup lang="ts">
import { useStrategies } from '../../stores/strategies';

const strategies = useStrategies();
const emit = defineEmits<{ pick: [id: string]; create: [] }>();
</script>

<template>
  <nav class="list" aria-label="Strategies">
    <button
      v-for="strategy in strategies.strategies"
      :key="strategy.id"
      type="button"
      class="entry"
      :class="{ on: !strategies.creating && strategy.id === strategies.currentId }"
      @click="emit('pick', strategy.id)"
    >
      <span class="name">{{ strategy.versions.find((v) => v.version === strategy.current)?.name ?? strategy.id }}</span>
      <span class="meta">{{ strategy.builtIn ? 'built-in' : 'custom' }}<template v-if="strategy.current > 0"> · v{{ strategy.current }}</template></span>
    </button>
    <button type="button" class="entry new" :class="{ on: strategies.creating }" @click="emit('create')">+ New strategy</button>
  </nav>
</template>

<style scoped>
.list {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.entry {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 10px;
  border: 0;
  border-radius: 8px;
  background: none;
  text-align: left;
}
.entry:hover {
  background: var(--surface-2);
}
.entry.on {
  background: var(--accent-soft);
  color: var(--accent);
}
.meta {
  color: var(--muted);
  font-size: 12px;
  white-space: nowrap;
}
.new {
  color: var(--muted);
}
</style>
