<script setup lang="ts">
import type { Autonomy, Budget, ReviewPolicy, StrategySettings, TaskSize } from '@drums/protocol';

/** The settings of a strategy as plain controls, one per field of `StrategySettings`. Empty means "not set". */
const props = defineProps<{ settings: StrategySettings; readonly?: boolean }>();
const emit = defineEmits<{ change: [settings: StrategySettings] }>();

const set = (change: Partial<StrategySettings>) => {
  const next: StrategySettings = { ...props.settings, ...change };
  for (const key of ['maxParallel', 'budget'] as const) if (next[key] === undefined) delete next[key];
  emit('change', next);
};

const whole = (text: string) => {
  const n = Number(text);
  return text.trim() && Number.isInteger(n) && n > 0 ? n : undefined;
};

const setBudget = (key: keyof Budget, text: string) => {
  const n = key === 'costUsd' ? Number(text) : whole(text);
  const value = text.trim() && n && n > 0 ? n : undefined;
  const budget: Budget = { ...props.settings.budget, [key]: value };
  if (value === undefined) delete budget[key];
  set({ budget: Object.keys(budget).length > 0 ? budget : undefined });
};
</script>

<template>
  <fieldset class="fields" :disabled="props.readonly">
    <label>
      Approvals
      <select :value="settings.autonomy" @change="set({ autonomy: Number(($event.target as HTMLSelectElement).value) as Autonomy })">
        <option :value="1">1 · the plan, each Coder task, and a stop after each result</option>
        <option :value="2">2 · the plan</option>
        <option :value="3">3 · none</option>
      </select>
    </label>
    <label>
      Reviews
      <select :value="settings.reviews" @change="set({ reviews: ($event.target as HTMLSelectElement).value as ReviewPolicy })">
        <option value="end">At the end</option>
        <option value="risky">After risky steps</option>
        <option value="milestone">After each milestone</option>
      </select>
    </label>
    <label>
      Task size
      <select :value="settings.taskSize" @change="set({ taskSize: ($event.target as HTMLSelectElement).value as TaskSize })">
        <option value="S">S</option>
        <option value="M">M</option>
        <option value="L">L</option>
      </select>
    </label>
    <label>
      Tasks at once
      <input :value="settings.maxParallel ?? ''" inputmode="numeric" placeholder="as configured" @change="set({ maxParallel: whole(($event.target as HTMLInputElement).value) })" />
    </label>
    <div class="budget">
      <span>Budget</span>
      <input :value="settings.budget?.costUsd ?? ''" inputmode="decimal" placeholder="$" aria-label="Budget in dollars" @change="setBudget('costUsd', ($event.target as HTMLInputElement).value)" />
      <input :value="settings.budget?.minutes ?? ''" inputmode="numeric" placeholder="min" aria-label="Budget in minutes" @change="setBudget('minutes', ($event.target as HTMLInputElement).value)" />
      <input :value="settings.budget?.tasks ?? ''" inputmode="numeric" placeholder="tasks" aria-label="Budget in tasks" @change="setBudget('tasks', ($event.target as HTMLInputElement).value)" />
    </div>
  </fieldset>
</template>

<style scoped>
.fields {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
  gap: 10px;
  margin: 0;
  padding: 0;
  border: 0;
  font-size: 13px;
}
label,
.budget {
  display: grid;
  gap: 4px;
  color: var(--muted);
}
.budget {
  grid-template-columns: auto repeat(3, 56px);
  align-items: center;
}
input,
select {
  padding: 4px 6px;
  border: 1px solid var(--line);
  border-radius: 6px;
  background: var(--bg);
  color: var(--ink);
}
</style>
