import type { RoleId, RolePrompt, RolePromptText, RolePromptVersion } from '@drums/protocol';
import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { api } from '../api/client';

/** What leaving unsaved edits asks. */
export const DISCARD = 'Discard your unsaved changes to this approach?';

/** The settings page for role prompts: which role is open, its draft, and a saved version being looked at. */
export const useRolePrompts = defineStore('rolePrompts', () => {
  const roles = ref<RolePrompt[]>([]);
  const currentId = ref<RoleId>();
  const versions = ref<RolePromptVersion[]>([]);
  /** What is in the editor. */
  const draft = ref('');
  /** A saved version shown read-only instead of the draft. */
  const viewing = ref<RolePromptText>();
  const busy = ref(false);

  const current = computed(() => roles.value.find((role) => role.id === currentId.value));
  const dirty = computed(() => current.value !== undefined && draft.value !== current.value.approach);

  const replace = (role: RolePrompt) => {
    roles.value = roles.value.map((entry) => (entry.id === role.id ? role : entry));
    draft.value = role.approach;
    viewing.value = undefined;
  };

  const loadVersions = async () => {
    versions.value = currentId.value ? await api.roleVersions(currentId.value) : [];
  };

  const select = async (id: RoleId) => {
    currentId.value = id;
    draft.value = current.value?.approach ?? '';
    viewing.value = undefined;
    await loadVersions();
  };

  const load = async () => {
    roles.value = await api.roles();
    const keep = roles.value.some((role) => role.id === currentId.value) ? currentId.value : roles.value[0]?.id;
    if (keep) await select(keep);
  };

  /** Runs one change against the server, then refreshes the version list. */
  const change = async (run: () => Promise<RolePrompt>) => {
    busy.value = true;
    try {
      replace(await run());
      await loadVersions();
    } finally {
      busy.value = false;
    }
  };

  const save = () => change(() => api.saveRole(currentId.value!, draft.value));
  const reset = () => change(() => api.resetRole(currentId.value!));
  /** Saves the version being looked at as a new version: history only ever grows. */
  const restore = () => {
    const text = viewing.value?.approach;
    return text === undefined ? Promise.resolve() : change(() => api.saveRole(currentId.value!, text));
  };
  const view = async (version: number) => {
    viewing.value = await api.roleVersion(currentId.value!, version);
  };
  const stopViewing = () => {
    viewing.value = undefined;
  };

  return { roles, currentId, current, versions, draft, viewing, busy, dirty, load, select, save, reset, restore, view, stopViewing };
});
