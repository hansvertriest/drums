import type { WorkspaceId, WorkspaceMetrics } from '@drums/protocol';
import { defineStore } from 'pinia';
import { ref } from 'vue';
import { api } from '../api/client';
import type { LiveModuleFactory } from '../live/registry';
import { useUi } from './ui';

/** At most one fetch per this long, however often the server says the figures changed. */
export const METRICS_REFETCH_MS = 500;

/** The open workspace's metrics, exactly as the server computed them. */
export const useMetrics = defineStore('metrics', () => {
  const metrics = ref<WorkspaceMetrics>();
  const workspace = ref<WorkspaceId>();

  const fetch = async () => {
    const id = workspace.value;
    if (!id) return;
    const next = await api.metrics(id);
    // A switch while it was on its way: these are another workspace's.
    if (id === workspace.value) metrics.value = next;
  };

  const open = (id: WorkspaceId) => {
    if (workspace.value !== id) metrics.value = undefined;
    workspace.value = id;
  };

  return { metrics, workspace, fetch, open };
});

export const metricsLive: LiveModuleFactory = () => {
  const store = useMetrics();
  const ui = useUi();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const refetch = () => {
    timer ??= setTimeout(() => {
      timer = undefined;
      void store.fetch().catch(ui.report);
    }, METRICS_REFETCH_MS);
  };
  return {
    handlers: { 'metrics.changed': refetch },
    load(state) {
      store.open(state.workspace.id);
      void store.fetch().catch(ui.report);
    },
    reset() {
      clearTimeout(timer);
      timer = undefined;
    },
  };
};
