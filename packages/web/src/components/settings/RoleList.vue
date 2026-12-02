<script setup lang="ts">
import type { RoleId } from '@drums/protocol';
import { useRolePrompts } from '../../stores/role-prompts';

const prompts = useRolePrompts();
const emit = defineEmits<{ pick: [id: RoleId] }>();
</script>

<template>
  <nav class="roles" aria-label="Roles">
    <button v-for="role in prompts.roles" :key="role.id" type="button" class="role" :class="{ on: role.id === prompts.currentId }" @click="emit('pick', role.id)">
      <span class="name">{{ role.name }}</span>
      <span class="version">{{ role.version === 0 ? 'built-in' : `v${role.version}` }}</span>
    </button>
  </nav>
</template>

<style scoped>
.roles {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.role {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 10px;
  border: 0;
  border-radius: 8px;
  background: none;
  text-align: left;
}
.role:hover {
  background: var(--surface-2);
}
.role.on {
  background: var(--accent-soft);
  color: var(--accent);
}
.version {
  color: var(--muted);
  font-size: 12px;
}
</style>
