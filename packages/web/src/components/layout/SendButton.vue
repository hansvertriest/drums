<script setup lang="ts">
import { useSendGroups } from '../../composables/useSendGroups';
import { useUi } from '../../stores/ui';

/** Send: fills in with an amber count when something is pending, and opens the breakdown (spec §2). */
const ui = useUi();
const { count } = useSendGroups();
</script>

<template>
  <button class="header-pill send" data-send-trigger :class="{ primary: count > 0 }" type="button" :aria-expanded="ui.sendOpen" @click="ui.sendOpen = !ui.sendOpen">
    <span>Send</span> <span class="count">{{ count }}</span>
  </button>
</template>

<style scoped>
.send.primary {
  border-color: var(--accent);
  background: var(--accent);
  color: var(--on-accent);
}
.count {
  min-width: 18px;
  padding: 0 5px;
  border-radius: 9px;
  font-weight: 600;
  text-align: center;
}
.primary .count {
  background: var(--mod);
  color: var(--on-accent);
}
</style>
