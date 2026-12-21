import type { HubEvent, OneOffSession, PermissionDecision, SessionLogEntry } from '@drums/protocol';
import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { api } from '../api/client';
import { useHubStream } from './hub-stream';
import { useUi } from './ui';

/** Where the hash points: Mission Control (with a workspace or Settings inside it), or a session tab. */
export type HubRoute =
  | { kind: 'mission-control'; workspace?: string; artifact?: string }
  | { kind: 'settings' }
  | { kind: 'session'; session: string };

const segment = (part: string | undefined) => (part ? decodeURIComponent(part) : undefined);

/** `#/` Mission Control, `#/w/<ws>` and `#/w/<ws>/a/<artifact>` a workspace in it, `#/settings/…`, `#/s/<session>` a session tab. */
export function parseHash(hash: string): HubRoute {
  if (hash.startsWith('#/settings')) return { kind: 'settings' };
  const session = /^#\/s\/([^/]+)\/?$/.exec(hash)?.[1];
  if (session) return { kind: 'session', session: decodeURIComponent(session) };
  const workspace = /^#\/w\/([^/]+)(?:\/a\/([^/]+))?\/?$/.exec(hash);
  if (workspace) {
    const artifact = segment(workspace[2]);
    return { kind: 'mission-control', workspace: decodeURIComponent(workspace[1]!), ...(artifact ? { artifact } : {}) };
  }
  return { kind: 'mission-control' };
}

export const sessionHash = (id: string) => `#/s/${encodeURIComponent(id)}`;
export const workspaceHash = (id: string, artifact?: string) => `#/w/${encodeURIComponent(id)}${artifact ? `/a/${encodeURIComponent(artifact)}` : ''}`;
/** True for anything tab 1 shows: Mission Control, a workspace or Settings. */
export const isMissionHash = (hash: string) => parseHash(hash).kind !== 'session';

/**
 * @entity hub-tab
 * @holds Browser state of one tab: its kind (mission-control or session), the session id for a session tab, and the route shown in it. Never stored: rebuilt from the open sessions and the hash.
 * @invariant Exactly one mission-control tab, always first, never closed.
 * @invariant One session tab per open one-off session.
 * @dependsOn one-off-session
 */
export type HubTab = { kind: 'mission-control'; id: 'mission-control'; route: string } | { kind: 'session'; id: string; session: OneOffSession; route: string };

/** The status dot of a session, in `StatusDot`'s words: working pulses, waiting needs you, error failed, idle plain. */
export const sessionDot = (session: OneOffSession) =>
  ({ working: 'running', 'waiting-permission': 'input', error: 'failed', idle: 'idle' })[session.status];

/** Log entries by seq, each once, oldest first: a reload and the live stream may both carry one. */
export function mergeLog(a: readonly SessionLogEntry[], b: readonly SessionLogEntry[]): SessionLogEntry[] {
  const bySeq = new Map<number, SessionLogEntry>();
  for (const entry of [...a, ...b]) bySeq.set(entry.seq, entry);
  return [...bySeq.values()].sort((x, y) => x.seq - y.seq);
}

/**
 * @mechanic hub-tabs
 * @responsibility Own the browser's tab model: Mission Control pinned first, one tab per open one-off session, and which tab and route is active.
 * @hides The hash scheme (`#/` Mission Control, `#/w/<workspace>` and `#/w/<workspace>/a/<artifact>` the workspace view inside tab 1, `#/s/<session>` a session tab), that the tab set is restored from the server's open sessions rather than stored in the browser, the ordering, and the last folder used (the folder of the newest session) as the new tab's preselection.
 * @interface `tabs`, `active`, `recent`, `lastFolder`, `folders`; `openNew(folder)`, `switchTo(tab)`, `replaceRoute(hash)`, `close(id)`, `reopen(id)`, `rename(id, title)`, `openWorkspace(id, artifact?)`, and a session's `log`, `send`, `interrupt`, `answer`.
 * @dependsOn hub-tab, one-off-sessions
 * @rejected Tabs kept in localStorage: they differ per device and drift from the server's sessions, which already know which are open.
 * @rejected Workspaces as tabs as well: two ways to reach a workspace, for little gain (rule r6).
 */
export const useHubTabs = defineStore('hub-tabs', () => {
  const ui = useUi();
  const hubStream = useHubStream();
  /** Every session the server knows, open or closed. */
  const sessions = ref<OneOffSession[]>([]);
  /** Logs of the sessions shown so far, by session id. */
  const logs = ref<Record<string, SessionLogEntry[]>>({});
  /** The quick picks the server offers: the configured repos. */
  const projectFolders = ref<string[]>([]);
  const hash = ref(window.location.hash);
  /**
   * Tab 1's own route, kept while a session tab is on top, so coming back lands where it was. It lives in memory only:
   * a reload on a session tab starts tab 1 on `#/`, Mission Control, and the workspace it showed is not restored (r5).
   */
  const missionRoute = ref(isMissionHash(hash.value) ? hash.value || '#/' : '#/');
  /** Tab 1's last route outside Settings: where leaving Settings goes back to, Mission Control or a workspace. */
  const pageRoute = ref(parseHash(hash.value).kind === 'mission-control' ? hash.value || '#/' : '#/');
  const loaded = ref(false);

  const route = computed(() => parseHash(hash.value));
  /** Open sessions in the order they were made, so a tab doesn't jump when its session gets busy. */
  const openSessions = computed(() => sessions.value.filter((s) => s.open).sort((a, b) => a.createdAt.localeCompare(b.createdAt)));
  const tabs = computed<HubTab[]>(() => [
    { kind: 'mission-control', id: 'mission-control', route: missionRoute.value },
    ...openSessions.value.map((session) => ({ kind: 'session' as const, id: session.id, session, route: sessionHash(session.id) })),
  ]);
  const active = computed(() => (route.value.kind === 'session' ? route.value.session : 'mission-control'));
  const activeSession = computed(() => sessions.value.find((s) => s.id === active.value));
  /** Closed sessions to reopen, most recently active first. */
  const recent = computed(() => sessions.value.filter((s) => !s.open).sort((a, b) => b.lastActiveAt.localeCompare(a.lastActiveAt)));
  /** The newest session's folder: the last one used. */
  const lastFolder = computed(() => [...sessions.value].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]?.folder);
  /** Recent sessions' folders, then the configured repos, each once. */
  const folders = computed(() => [
    ...new Set([...[...sessions.value].sort((a, b) => b.lastActiveAt.localeCompare(a.lastActiveAt)).map((s) => s.folder), ...projectFolders.value]),
  ]);

  const upsert = (session: OneOffSession) => {
    const at = sessions.value.findIndex((s) => s.id === session.id);
    if (at === -1) sessions.value = [...sessions.value, session];
    else sessions.value = sessions.value.map((s, i) => (i === at ? session : s));
  };

  const go = (to: string) => {
    if (window.location.hash !== to) window.location.hash = to;
    else follow();
  };

  /** The hash changed: a session tab that isn't open is opened, an unknown one leads back to Mission Control. Its view loads the log. */
  const follow = () => {
    hash.value = window.location.hash;
    if (isMissionHash(hash.value)) missionRoute.value = hash.value || '#/';
    if (parseHash(hash.value).kind === 'mission-control') pageRoute.value = hash.value || '#/';
    const now = route.value;
    if (now.kind !== 'session' || !loaded.value) return;
    const session = sessions.value.find((s) => s.id === now.session);
    // Replaced, not pushed: Back would land on the unknown tab and bounce forward again.
    if (!session) window.location.replace(missionRoute.value);
    else if (!session.open) void reopen(session.id).catch(ui.report);
  };

  /** Entries that arrived while a log's first load was on its way: the load may have been read before them. */
  const arriving = new Map<string, SessionLogEntry[]>();
  const loadLog = async (id: string) => {
    // Already subscribed to the hub stream: catch what comes during the GET, then merge it in by seq.
    if (!logs.value[id]) arriving.set(id, arriving.get(id) ?? []);
    try {
      const detail = await api.session(id);
      upsert(detail.session);
      logs.value = { ...logs.value, [id]: mergeLog(mergeLog(detail.log, arriving.get(id) ?? []), logs.value[id] ?? []) };
    } finally {
      arriving.delete(id);
    }
  };

  const reload = async () => {
    const [list, picks] = await Promise.all([api.sessions(), api.folders().catch(() => [])]);
    // A `session.updated` that came while the list was on its way may be newer than what the list says.
    const known = new Map(sessions.value.map((s) => [s.id, s]));
    sessions.value = list.map((listed) => {
      const live = known.get(listed.id);
      return live && live.lastActiveAt > listed.lastActiveAt ? live : listed;
    });
    projectFolders.value = picks;
    loaded.value = true;
    // Logs shown before a reconnect may have missed entries.
    await Promise.all(Object.keys(logs.value).map((id) => loadLog(id)));
    follow();
  };

  const onEvent = (event: HubEvent) => {
    if (event.type === 'session.event') {
      const log = logs.value[event.session];
      // A log not loaded yet comes whole when it is shown; one loading now keeps the entry for the merge.
      if (log) logs.value = { ...logs.value, [event.session]: mergeLog(log, [event.entry]) };
      else arriving.get(event.session)?.push(event.entry);
    } else if (event.type === 'session.added' || event.type === 'session.updated') upsert(event.session);
  };

  let unsubscribe: (() => void) | undefined;
  /** Load the tabs and follow the hub stream and the hash. Once per page. */
  const start = () => {
    if (unsubscribe) return;
    window.addEventListener('hashchange', follow);
    // A failed load stays quiet: the workspace stream already tells of an outage, and the next connect reloads.
    const load = () => void reload().catch(() => undefined);
    unsubscribe = hubStream.follow({ onEvent, onConnect: load });
    load();
  };
  const stop = () => {
    window.removeEventListener('hashchange', follow);
    unsubscribe?.();
    unsubscribe = undefined;
  };

  /** Rewrites tab 1's address in place, with no history entry and no `hashchange`; tab 1 comes back to it after a session tab. */
  const replaceRoute = (to: string) => {
    history.replaceState(history.state, '', to);
    follow();
  };

  const switchTo = (tab: HubTab | 'mission-control') => go(tab === 'mission-control' ? missionRoute.value : tab.route);
  const openWorkspace = (id: string, artifact?: string) => go(workspaceHash(id, artifact));

  const openNew = async (folder: string, message?: string, trust = false) => {
    const session = await api.createSession(folder, message, trust);
    upsert(session);
    logs.value = { ...logs.value, [session.id]: logs.value[session.id] ?? [] };
    go(sessionHash(session.id));
    return session;
  };

  /** Closing keeps the session: Recent sessions reopens it. The tab on its right, or else on its left, takes over. */
  const close = async (id: string) => {
    const at = tabs.value.findIndex((tab) => tab.id === id);
    const next = tabs.value[at + 1] ?? tabs.value[at - 1] ?? tabs.value[0]!;
    upsert(await api.updateSession(id, { open: false }));
    if (active.value === id) switchTo(next);
  };

  const reopen = async (id: string) => {
    upsert(await api.updateSession(id, { open: true }));
    go(sessionHash(id));
  };

  const rename = async (id: string, title: string) => upsert(await api.updateSession(id, { title }));
  const send = async (id: string, text: string) => upsert(await api.sendToSession(id, text));
  const interrupt = (id: string) => api.interruptSession(id);
  const answer = (id: string, request: string, decision: PermissionDecision) => api.answerSessionPermission(id, request, decision);

  return {
    sessions,
    logs,
    tabs,
    route,
    pageRoute,
    active,
    activeSession,
    recent,
    lastFolder,
    folders,
    start,
    stop,
    onEvent,
    loadLog,
    switchTo,
    replaceRoute,
    openWorkspace,
    openNew,
    close,
    reopen,
    rename,
    send,
    interrupt,
    answer,
  };
});
