<script setup lang="ts">
import type { Autonomy } from '@drums/protocol';
import { computed, onMounted, ref, watch } from 'vue';
import { api } from '../../api/client';
import { useOrchestration } from '../../stores/orchestration';
import { useUi } from '../../stores/ui';

const orchestration = useOrchestration();
const ui = useUi();

onMounted(() => void orchestration.loadStrategies().catch(ui.report));

/** The pinned strategy as listed, and whether it has a newer version than the one this workspace runs. */
const pinned = computed(() => orchestration.strategies.find((s) => s.id === orchestration.strategy?.id));
const updateAvailable = computed(() => pinned.value !== undefined && orchestration.strategy !== undefined && pinned.value.current !== orchestration.strategy.version);
const nameOf = (id: string) => {
  const strategy = orchestration.strategies.find((s) => s.id === id);
  return strategy?.versions.find((v) => v.version === strategy.current)?.name ?? id;
};
/** The name of a pinned strategy that isn't listed (hidden or deleted), read from the version it runs. */
const unlistedName = ref<string>();
watch(
  () => (pinned.value || !orchestration.strategy ? undefined : orchestration.strategy),
  (unlisted) => {
    unlistedName.value = undefined;
    if (!unlisted) return;
    void api
      .strategyVersion(unlisted.id, unlisted.version)
      .then((version) => (unlistedName.value = version.name))
      .catch(() => undefined);
  },
  { immediate: true },
);
const asked = ref(false);
const runRetrospective = () => {
  if (!orchestration.workspace) return;
  void api
    .requestRetrospective(orchestration.workspace)
    .then(() => (asked.value = true))
    .catch(ui.report);
};
const switchTo = (id: string) => {
  if (!id || (id === orchestration.strategy?.id && !updateAvailable.value)) return;
  void orchestration.update({ strategy: id }).catch(ui.report);
};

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
      Strategy<template v-if="orchestration.strategy"> · v{{ orchestration.strategy.version }}</template>
      <select :value="orchestration.strategy?.id ?? ''" @change="switchTo(($event.target as HTMLSelectElement).value)">
        <option v-if="orchestration.strategy && !pinned" :value="orchestration.strategy.id">{{ unlistedName ?? orchestration.strategy.id }}</option>
        <option v-for="strategy in orchestration.strategies" :key="strategy.id" :value="strategy.id">{{ nameOf(strategy.id) }}</option>
      </select>
    </label>
    <button v-if="updateAvailable" type="button" class="action-button update" @click="switchTo(orchestration.strategy!.id)">An update is available: use v{{ pinned!.current }}</button>
    <label>
      Approvals
      <select :value="orchestration.autonomy" @change="setAutonomy">
        <option v-for="level in LEVELS" :key="level.value" :value="level.value">{{ level.label }}</option>
      </select>
    </label>
    <button type="button" class="action-button retro" :disabled="asked" @click="runRetrospective">{{ asked ? 'Retrospective asked for' : 'Run retrospective' }}</button>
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
.update,
.retro {
  justify-self: start;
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
