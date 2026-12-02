import type { AgentId, MapState, RepoName, WorkspaceId } from '@drums/protocol';
import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { api } from '../api/client';
import type { LiveModuleFactory } from '../live/registry';
import { useUi } from './ui';

type MapRepo = MapState['repos'][number];

/** The repos around the map: which frames there are, and their counts. Dyffle's own page does the rest. */
export const useMap = defineStore('map', () => {
  const repos = ref<MapRepo[]>([]);
  const branch = ref<string>();
  const shown = ref<RepoName>();
  const commentsTo = ref<AgentId>();

  const current = computed(() => repos.value.find((repo) => repo.name === shown.value) ?? repos.value[0]);
  const pendingComments = computed(() => repos.value.reduce((total, repo) => total + repo.pendingComments, 0));

  const load = async (workspace: WorkspaceId) => {
    const state = await api.map(workspace);
    repos.value = state.repos;
    branch.value = state.branch;
    commentsTo.value = state.commentsTo;
  };

  const reset = () => {
    repos.value = [];
    branch.value = undefined;
    shown.value = undefined;
    commentsTo.value = undefined;
  };

  return { repos, branch, shown, commentsTo, current, pendingComments, load, reset };
});

/** A busy workspace changes many times a second; the counts around the map need no more than this. */
const MAP_REFRESH_MS = 250;

export const mapLive: LiveModuleFactory = () => {
  const map = useMap();
  const ui = useUi();
  /** The workspace on screen: a refresh that comes due after a switch must not load the old one. */
  let workspace: WorkspaceId | undefined;
  /** Many events can come at once while an agent works. */
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    handlers: {
      // The frame follows its own session; what happens during a build changes nothing out here.
      'map.changed': (event) => {
        if (event.aspect === 'status') return;
        timer ??= setTimeout(() => {
          timer = undefined;
          if (workspace) void map.load(workspace).catch(ui.report);
        }, MAP_REFRESH_MS);
      },
    },
    load(state) {
      workspace = state.workspace.id;
      map.reset();
      if (state.workspace.repos.length > 0) void map.load(state.workspace.id).catch(ui.report);
    },
    reset() {
      clearTimeout(timer);
      timer = undefined;
      workspace = undefined;
    },
  };
};
