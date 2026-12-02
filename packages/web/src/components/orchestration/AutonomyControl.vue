<script setup lang="ts">
import type { Autonomy } from '@drums/protocol';
import { ref, watch } from 'vue';
import { useOrchestration } from '../../stores/orchestration';
import { useUi } from '../../stores/ui';

const orchestration = useOrchestration();
const ui = useUi();

const LEVELS: Array<{ value: Autonomy; label: string }> = [
  { value: 1, label: 'Ask for the plan and each Coder task' },
  { value: 2, label: 'Ask for the plan' },
  { value: 3, label: "Don't ask" },
];

/** Empty means no limit. */
const cost = ref('');
const minutes = ref('');
const tasks = ref('');
const sync = () => {
  cost.value = orchestration.budget?.costUsd?.toString() ?? '';
  minutes.value = orchestration.budget?.minutes?.toString() ?? '';
  tasks.value = orchestration.budget?.tasks?.toString() ?? '';
};
watch(() => orchestration.budget, sync, { immediate: true });

const number = (text: string, whole: boolean) => {
  const n = Number(text);
  return text.trim() && n > 0 && (!whole || Number.isInteger(n)) ? n : undefined;
};

const setAutonomy = (event: Event) => {
  const value = Number((event.target as HTMLSelectElement).value) as Autonomy;
  void orchestration.update({ autonomy: value }).catch(ui.report);
};

const saveBudget = () => {
  const next = { costUsd: number(cost.value, false), minutes: number(minutes.value, true), tasks: number(tasks.value, true) };
  const set = Object.fromEntries(Object.entries(next).filter(([, value]) => value !== undefined));
  void orchestration.update({ budget: Object.keys(set).length > 0 ? set : null }).catch(ui.report);
};
</script>

<template>
  <section class="autonomy" aria-label="Orchestration">
    <label>
      Approvals
      <select :value="orchestration.autonomy" @change="setAutonomy">
        <option v-for="level in LEVELS" :key="level.value" :value="level.value">{{ level.label }}</option>
      </select>
    </label>
    <form class="budget" @submit.prevent="saveBudget">
      <span>Budget</span>
      <input v-model="cost" inputmode="decimal" placeholder="$" aria-label="Budget in dollars" />
      <input v-model="minutes" inputmode="numeric" placeholder="min" aria-label="Budget in minutes" />
      <input v-model="tasks" inputmode="numeric" placeholder="tasks" aria-label="Budget in tasks" />
      <button type="submit" class="action-button">Set</button>
    </form>
  </section>
</template>

<style scoped>
.autonomy {
  display: grid;
  gap: 8px;
  margin-top: 12px;
  font-size: 13px;
}
label {
  display: grid;
  gap: 4px;
  color: var(--muted);
}
.budget {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--muted);
}
.budget input {
  width: 56px;
  padding: 4px 6px;
  border: 1px solid var(--line);
  border-radius: 6px;
  background: var(--bg);
  color: var(--ink);
}
</style>
