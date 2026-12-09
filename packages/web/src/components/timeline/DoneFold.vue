<script setup lang="ts">
/** The finished tasks and the messages before the first open one, folded into one row. */
defineProps<{ count: number; open: boolean }>();
defineEmits<{ toggle: [] }>();
</script>

<template>
  <button type="button" class="fold" :aria-expanded="open" @click="$emit('toggle')">
    <span aria-hidden="true">{{ open ? '▾' : '▸' }}</span> {{ count }} done
  </button>
</template>

<style scoped>
.fold {
  display: block;
  width: 100%;
  padding: 6px 10px;
  border: 1px dashed var(--line);
  border-radius: 8px;
  background: none;
  color: var(--muted);
  font-size: 12.5px;
  text-align: left;
}
.fold:hover {
  color: var(--ink);
}
</style>
