import { defineStore } from 'pinia';
import { ref } from 'vue';
import { parseHash } from './hub-tabs';

/** The hash of the settings page for role prompts. Anything else is the workspace view. */
export const SETTINGS_HASH = '#/settings/roles';
export const isSettingsHash = (hash: string) => hash.startsWith('#/settings');
export const STRATEGIES_HASH = '#/settings/strategies';
/** Which page tab 1 shows for a hash: Settings, a workspace (`#/w/…`), or else Mission Control. Read the way `parseHash` reads it. */
export const pageOf = (hash: string): 'mission' | 'workspace' | 'settings' => {
  const route = parseHash(hash);
  return route.kind === 'settings' ? 'settings' : route.kind === 'mission-control' && route.workspace ? 'workspace' : 'mission';
};
/** Which section of Settings a hash opens. */
export const settingsSectionOf = (hash: string): 'roles' | 'strategies' => (hash.startsWith(STRATEGIES_HASH) ? 'strategies' : 'roles');

export const useUi = defineStore('ui', () => {
  const showSteps = ref(false);
  const showChanges = ref(true);
  const newWorkspaceOpen = ref(false);
  const addAgentOpen = ref(false);
  const sendOpen = ref(false);
  /** A refusal or failure to show the user. */
  const error = ref<string>();

  /** Phones: the workspaces drawer. */
  const drawerOpen = ref(false);
  /** Phones: the height left above the keyboard, while it is up. */
  const keyboardHeight = ref<number>();
  /** The workspace's status, branch, repos and archive button. */
  const detailsOpen = ref(false);
  /** Where the list of versions opens, while it is open. */
  const versionsAt = ref<{ left: number; top: number }>();
  /** The first load is on its way. */
  const booting = ref(false);
  /** The server doesn't answer: an installed app has no address bar to reload from. */
  const offline = ref(false);
  /** Which page is on screen; follows the URL's hash. */
  const page = ref<'mission' | 'workspace' | 'settings'>(pageOf(window.location.hash));
  const settingsSection = ref(settingsSectionOf(window.location.hash));
  /** Workspaces whose pinned Orchestrator node shows its artifact cards; it starts as one line. */
  const pinOpen = ref<Record<string, boolean>>({});

  const report = (cause: unknown) => {
    error.value = cause instanceof Error ? cause.message : String(cause);
  };

  return {
    page,
    settingsSection,
    showSteps,
    showChanges,
    newWorkspaceOpen,
    addAgentOpen,
    sendOpen,
    error,
    drawerOpen,
    keyboardHeight,
    detailsOpen,
    versionsAt,
    booting,
    offline,
    pinOpen,
    report,
  };
});
