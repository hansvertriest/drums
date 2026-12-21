import type { AgentId, ArtifactId, CreateWorkspaceRequest, DomainEvent, WorkspaceId, WorkspaceState, WorkspaceSummary } from '@drums/protocol';
import { defineStore } from 'pinia';
import { computed, ref, watch } from 'vue';
import { api } from '../api/client';
import { subscribe } from '../api/live';
import { liveModules } from '../live/modules';
import { dispatchTo } from '../live/registry';
import { useAgents } from './agents';
import { useArtifacts } from './artifacts';
import { recallTabs, rememberTabs } from './last-tabs';
import { useNews } from './news';
import { useHubStream } from './hub-stream';
import { parseHash, useHubTabs, workspaceHash } from './hub-tabs';
import { useUi } from './ui';

/** A busy workspace changes many times a second; the strip needs no more than this. */
const LIST_REFRESH_MS = 250;
/** The stream reconnects by itself; only say so if that doesn't work out. */
const STREAM_DOWN_MS = 8000;

export const useWorkspaces = defineStore('workspaces', () => {
  const workspaces = ref<WorkspaceSummary[]>([]);
  const currentId = ref<WorkspaceId>();
  const current = computed(() => workspaces.value.find((workspace) => workspace.id === currentId.value));
  let unsubscribe: (() => void) | undefined;

  const agents = useAgents();
  const artifacts = useArtifacts();
  const ui = useUi();
  const news = useNews();
  /** Each store's own handling of the stream; see `live/modules.ts`. */
  const live = liveModules.map((create) => create());

  const loadState = (state: WorkspaceState) => {
    for (const module of live) module.load?.(state);
  };
  const dispatch = (event: DomainEvent) => dispatchTo(live, event);

  const refreshList = async () => {
    workspaces.value = await api.listWorkspaces();
    news.update(workspaces.value, currentId.value);
  };

  let listTimer: ReturnType<typeof setTimeout> | undefined;
  const scheduleListRefresh = () => {
    listTimer ??= setTimeout(() => {
      listTimer = undefined;
      void refreshList().catch(ui.report);
    }, LIST_REFRESH_MS);
  };

  /**
   * Keeps the list live from the hub stream too, so Mission Control follows every workspace while none is open.
   * Once per page; returns how to stop.
   */
  const hubStream = useHubStream();
  let unfollowHub: (() => void) | undefined;
  const follow = () => {
    unfollowHub ??= hubStream.follow({
      onEvent: (event) => {
        if (event.type === 'workspaces.changed') scheduleListRefresh();
      },
      onConnect: scheduleListRefresh,
    });
    return () => {
      unfollowHub?.();
      unfollowHub = undefined;
    };
  };

  /** The workspace whose tabs are on screen. Unset while one opens, when the tabs are cleared and then default to the first. */
  let tabsShownFor: WorkspaceId | undefined;

  watch([() => agents.currentId, () => artifacts.currentId], ([agent, artifact]) => {
    if (tabsShownFor !== undefined && tabsShownFor === currentId.value) rememberTabs(tabsShownFor, { agent, artifact });
  });

  /** Once per `open`, so later reloads leave the tabs alone. A saved tab that is gone keeps the default. */
  const restoreTabs = (id: WorkspaceId) => {
    const { agent, artifact } = recallTabs(id);
    if (agents.open.some((a) => a.id === agent)) agents.currentId = agent;
    if (artifacts.shown.some((a) => a.id === artifact)) artifacts.open(artifact!);
  };

  /** Events that arrive while a reload is on its way: the state it returns may be older than they are. */
  const inFlight = new Set<DomainEvent[]>();

  const reload = async (id: WorkspaceId) => {
    const missed: DomainEvent[] = [];
    inFlight.add(missed);
    try {
      const state = await api.workspace(id);
      if (id === currentId.value) {
        loadState(state);
        if (tabsShownFor !== id) restoreTabs(id);
        tabsShownFor = id;
        missed.forEach(dispatch);
      }
    } finally {
      inFlight.delete(missed);
    }
  };

  let downTimer: ReturnType<typeof setTimeout> | undefined;
  const clearDownTimer = () => {
    clearTimeout(downTimer);
    downTimer = undefined;
  };

  const open = async (id: WorkspaceId) => {
    unsubscribe?.();
    clearDownTimer();
    tabsShownFor = undefined;
    currentId.value = id;
    news.update(workspaces.value, id);
    ui.detailsOpen = false;
    // Opened from Mission Control (a launch, a pick): the workspace takes tab 1; its hash follows below.
    if (ui.page === 'mission') ui.page = 'workspace';
    for (const module of live) module.reset?.();
    // The settings page keeps its own address; a workspace opening behind it doesn't take that over.
    // So does a session tab on top; and a hash that names this workspace already, with its artifact, stays as it is.
    const route = parseHash(window.location.hash);
    if (route.kind === 'mission-control' && route.workspace !== id) window.location.hash = workspaceHash(id);
    unsubscribe = subscribe(id, {
      onEvent(event) {
        for (const missed of inFlight) missed.push(event);
        dispatch(event);
      },
      onConnect: () => {
        clearDownTimer();
        ui.offline = false;
        void reload(id).catch(ui.report);
      },
      onDisconnect: () => {
        downTimer ??= setTimeout(() => {
          downTimer = undefined;
          ui.offline = true;
        }, STREAM_DOWN_MS);
      },
      onWorkspacesChanged: scheduleListRefresh,
    });
    await reload(id);
  };

  /** Drums picks the role. Opens the new agent's tab. */
  const addAgent = async (instruction: string) => {
    if (!currentId.value) return;
    const agent = await api.addAgent(currentId.value, instruction);
    agents.add(agent);
    agents.currentId = agent.id;
  };

  /** An orchestrated workspace opened without a goal: the first message becomes its goal and starts the orchestrator. */
  const begin = async (goal: string) => {
    if (!currentId.value) return undefined;
    const agent = await api.begin(currentId.value, goal);
    agents.add(agent);
    await refreshList();
    return agent;
  };

  const closeAgent = async (id: AgentId) => {
    if (!currentId.value) return;
    await api.closeAgent(currentId.value, id);
    agents.close(id);
  };

  /** A finished task's agent, open again: it becomes the one the composer sends to. */
  const reopenAgent = async (id: AgentId) => {
    if (!currentId.value) return;
    agents.reopen(await api.reopenAgent(currentId.value, id));
    agents.currentId = id;
  };

  const setArchived = async (archived: boolean) => {
    if (!currentId.value) return;
    await (archived ? api.archive(currentId.value) : api.restore(currentId.value));
    await refreshList();
  };

  const setArtifactArchived = async (id: ArtifactId, archived: boolean) => {
    if (!currentId.value) return;
    artifacts.replace(await api.setArtifactArchived(currentId.value, id, archived));
  };

  /**
   * Follows a link to a workspace, and to an artifact in it (`#/w/<ws>/a/<artifact>`). The `/a/` part is a one-shot
   * instruction: the hash drops it first, so closing the artifact, coming back from a session tab or reloading
   * doesn't open it again. Dropped before the artifact opens, so the history step that opening pushes sits on
   * `#/w/<ws>` and Back closes the artifact without a `hashchange`.
   */
  const openLink = async (id: WorkspaceId, artifact?: ArtifactId) => {
    if (artifact) useHubTabs().replaceRoute(workspaceHash(id));
    if (id !== currentId.value) await open(id);
    if (artifact && artifacts.shown.some((a) => a.id === artifact)) artifacts.open(artifact);
  };

  /** Makes the workspace and opens it; answers with its id. */
  const create = async (request: CreateWorkspaceRequest): Promise<WorkspaceId> => {
    const state = await api.createWorkspace(request);
    await refreshList();
    await open(state.workspace.id);
    return state.workspace.id;
  };

  /** On page load and on trying again: back to the workspace in the URL; without one, Mission Control stays. */
  const boot = async () => {
    ui.booting = !current.value;
    try {
      try {
        await refreshList();
      } catch {
        ui.offline = true;
        return;
      }
      ui.offline = false;
      const route = parseHash(window.location.hash);
      const wanted = route.kind === 'mission-control' ? route.workspace : undefined;
      const first = workspaces.value.find((workspace) => workspace.id === wanted);
      // A link to a workspace that is gone (an old bookmark, an archived-and-deleted one): Mission Control, not an empty page.
      if (wanted && !first) {
        ui.page = 'mission';
        window.location.replace('#/');
        return;
      }
      // A deep link to an artifact (`#/w/<ws>/a/<artifact>`) opens it too, as following the link inside the app does.
      if (first) await openLink(first.id, route.kind === 'mission-control' ? route.artifact : undefined);
    } finally {
      ui.booting = false;
    }
  };

  return { workspaces, currentId, current, refreshList, follow, open, openLink, create, addAgent, begin, closeAgent, reopenAgent, setArchived, setArtifactArchived, boot };
});
