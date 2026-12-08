import type { Strategy, StrategyDraft, StrategyVersion } from '@drums/protocol';
import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { api } from '../api/client';

/** A plain copy: drafts are edited in place, and store state is reactive (which structuredClone can't copy). */
const draftOf = ({ name, whenToUse, playbook, settings }: StrategyDraft): StrategyDraft => JSON.parse(JSON.stringify({ name, whenToUse, playbook, settings })) as StrategyDraft;
/** JSON with sorted keys, so a setting changed and changed back compares equal. */
const stable = (value: unknown): string =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? `{${Object.keys(value)
        .sort()
        .map((key) => `${JSON.stringify(key)}:${stable((value as Record<string, unknown>)[key])}`)
        .join(',')}}`
    : JSON.stringify(value);
const same = (a: StrategyDraft, b: StrategyDraft) => stable(draftOf(a)) === stable(draftOf(b));

/** The Strategies section of Settings: which strategy is open, its draft, and a saved version being looked at. */
export const useStrategies = defineStore('strategies', () => {
  const strategies = ref<Strategy[]>([]);
  const currentId = ref<string>();
  /** A new strategy being written: not saved yet, so it has no id. */
  const creating = ref(false);
  const draft = ref<StrategyDraft>();
  const viewing = ref<StrategyVersion>();
  const busy = ref(false);

  const current = computed(() => strategies.value.find((s) => s.id === currentId.value));
  /** The version the open strategy's workspaces start with. */
  const currentVersion = computed(() => current.value?.versions.find((v) => v.version === current.value?.current));
  const dirty = computed(() => {
    if (!draft.value) return false;
    if (creating.value) return true;
    return currentVersion.value !== undefined && !same(draft.value, currentVersion.value);
  });

  const select = (id: string) => {
    currentId.value = id;
    creating.value = false;
    viewing.value = undefined;
    draft.value = currentVersion.value && draftOf(currentVersion.value);
  };

  const load = async () => {
    strategies.value = await api.strategies();
    const keep = strategies.value.some((s) => s.id === currentId.value) ? currentId.value : strategies.value[0]?.id;
    if (keep && !creating.value) select(keep);
  };

  /** A new strategy starts as a copy of the open one: no defaults of its own in the web. */
  const startNew = () => {
    const from = currentVersion.value ?? strategies.value[0]?.versions.at(-1);
    if (!from) return;
    creating.value = true;
    viewing.value = undefined;
    draft.value = { ...draftOf(from), name: `${from.name} (copy)` };
  };

  const replace = (strategy: Strategy) => {
    const at = strategies.value.findIndex((s) => s.id === strategy.id);
    if (at === -1) strategies.value.push(strategy);
    else strategies.value[at] = strategy;
    select(strategy.id);
  };

  const run = async (action: () => Promise<void>) => {
    busy.value = true;
    try {
      await action();
    } finally {
      busy.value = false;
    }
  };

  const save = () =>
    run(async () => {
      if (!draft.value) return;
      replace(creating.value ? await api.createStrategy(draft.value) : await api.saveStrategy(currentId.value!, draft.value));
    });
  /** A custom strategy goes; a built-in goes back to version 0. */
  const removeOrReset = () =>
    run(async () => {
      if (!current.value) return;
      if (current.value.builtIn) return replace(await api.resetStrategy(current.value.id));
      await api.deleteStrategy(current.value.id);
      strategies.value = strategies.value.filter((s) => s.id !== current.value?.id);
      const next = strategies.value[0]?.id;
      if (next) select(next);
    });
  /** Saves the version being looked at as a new version: history only ever grows. */
  const restore = () =>
    run(async () => {
      if (!viewing.value || !currentId.value) return;
      replace(await api.saveStrategy(currentId.value, draftOf(viewing.value)));
    });
  const view = (version: number) => {
    viewing.value = current.value?.versions.find((v) => v.version === version);
  };
  const stopViewing = () => {
    viewing.value = undefined;
  };
  const cancelNew = () => {
    if (currentId.value) select(currentId.value);
  };

  return { strategies, currentId, current, currentVersion, creating, draft, viewing, busy, dirty, load, select, startNew, save, removeOrReset, restore, view, stopViewing, cancelNew };
});
