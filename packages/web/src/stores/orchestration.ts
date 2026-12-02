import type { Autonomy, Budget, UpdateWorkspaceRequest, WorkspaceId, WorkspaceMode } from '@drums/protocol';
import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { api } from '../api/client';
import type { LiveModuleFactory } from '../live/registry';

/** How the open workspace runs: peer or orchestrated, and for an orchestrated one its autonomy and budget. */
export const useOrchestration = defineStore('orchestration', () => {
  const workspace = ref<WorkspaceId>();
  const mode = ref<WorkspaceMode>('peer');
  const autonomy = ref<Autonomy>(2);
  const budget = ref<Budget>();
  const orchestrated = computed(() => mode.value === 'orchestrated');

  const load = (id: WorkspaceId, next: { mode?: WorkspaceMode | undefined; autonomy?: Autonomy | undefined; budget?: Budget | undefined }) => {
    workspace.value = id;
    mode.value = next.mode ?? 'peer';
    autonomy.value = next.autonomy ?? 2;
    budget.value = next.budget;
  };

  const update = async (change: UpdateWorkspaceRequest) => {
    if (!workspace.value) return;
    const saved = await api.updateWorkspace(workspace.value, change);
    load(saved.id, saved);
  };

  return { workspace, mode, autonomy, budget, orchestrated, load, update };
});

export const orchestrationLive: LiveModuleFactory = () => {
  const orchestration = useOrchestration();
  return {
    handlers: {},
    load: (state) => orchestration.load(state.workspace.id, state.workspace),
  };
};
