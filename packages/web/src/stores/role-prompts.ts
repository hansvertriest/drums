import type { CreateRoleRequest, CustomRoleSettings, RoleId, RoleOptions, RolePrompt, RolePromptText, RolePromptVersion } from '@drums/protocol';
import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { api } from '../api/client';

/** What leaving unsaved edits asks. */
export const DISCARD = 'Discard your unsaved changes to this approach?';

/** What a new agent starts with: the tools the scoper and researcher get. */
export const DEFAULT_TOOLS = ['post', 'artifact_list', 'artifact_read', 'artifact_create', 'artifact_update', 'request_input', 'handover', 'feed'];

const blank = (): CreateRoleRequest => ({ name: '', summary: '', approach: '', tools: [...DEFAULT_TOOLS], access: 'tools-only' });

/** The same fields in the same order, so a draft compares by its JSON. */
const settingsOf = (definition: CustomRoleSettings): CustomRoleSettings => ({
  name: definition.name,
  summary: definition.summary,
  tools: [...definition.tools],
  access: definition.access ?? 'tools-only',
  needsRepo: definition.needsRepo ?? false,
  handoverNeedsOk: definition.handoverNeedsOk ?? false,
  ...(definition.defaultArtifactKind ? { defaultArtifactKind: definition.defaultArtifactKind } : {}),
  ...(definition.defaultTaskKind ? { defaultTaskKind: definition.defaultTaskKind } : {}),
});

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
  /** The "+ New agent" form is open instead of a role. */
  const creating = ref(false);
  const newRole = ref<CreateRoleRequest>(blank());
  /** The open role's name, summary, tools and flags as edited, built-in or custom. */
  const definition = ref<CustomRoleSettings>();
  /** What the forms offer: tools, access, task kinds. Loaded once. */
  const options = ref<RoleOptions>();

  const current = computed(() => (creating.value ? undefined : roles.value.find((role) => role.id === currentId.value)));
  const definitionDirty = computed(() => {
    const saved = current.value?.definition;
    return saved !== undefined && definition.value !== undefined && JSON.stringify(settingsOf(definition.value)) !== JSON.stringify(settingsOf(saved));
  });
  const dirty = computed(() => {
    if (creating.value) return JSON.stringify(newRole.value) !== JSON.stringify(blank());
    return current.value !== undefined && (draft.value !== current.value.approach || definitionDirty.value);
  });

  const editDefinition = (role: RolePrompt | undefined) => {
    definition.value = role ? settingsOf(role.definition) : undefined;
  };

  const replace = (role: RolePrompt) => {
    // Saving the approach keeps details still being edited.
    const keepDefinition = definitionDirty.value;
    roles.value = roles.value.map((entry) => (entry.id === role.id ? role : entry));
    draft.value = role.approach;
    viewing.value = undefined;
    if (!keepDefinition) editDefinition(role);
  };

  const loadOptions = async () => {
    options.value ??= await api.roleOptions();
  };

  const loadVersions = async () => {
    versions.value = currentId.value ? await api.roleVersions(currentId.value) : [];
  };

  const select = async (id: RoleId) => {
    creating.value = false;
    currentId.value = id;
    draft.value = current.value?.approach ?? '';
    viewing.value = undefined;
    editDefinition(current.value);
    await Promise.all([loadVersions(), loadOptions()]);
  };

  const load = async () => {
    roles.value = await api.roles();
    const keep = roles.value.some((role) => role.id === currentId.value) ? currentId.value : roles.value[0]?.id;
    if (keep && !creating.value) await select(keep);
  };

  /** Opens the "+ New agent" form. */
  const startNew = async () => {
    newRole.value = blank();
    viewing.value = undefined;
    creating.value = true;
    await loadOptions();
  };
  const cancelNew = () => {
    creating.value = false;
    if (currentId.value) void select(currentId.value);
  };

  /** Creates the agent and opens it in the list. */
  const create = async () => {
    busy.value = true;
    try {
      const { needsRepo, handoverNeedsOk, defaultTaskKind, ...rest } = newRole.value;
      const role = await api.createRole({ ...rest, ...(needsRepo ? { needsRepo } : {}), ...(handoverNeedsOk ? { handoverNeedsOk } : {}), ...(defaultTaskKind ? { defaultTaskKind } : {}) });
      roles.value = [...roles.value, role];
      creating.value = false;
      await select(role.id);
    } finally {
      busy.value = false;
    }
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
  const saveDefinition = () => change(() => api.saveRoleDefinition(currentId.value!, settingsOf(definition.value!)));
  /** A built-in's details go back to the code's. Its approach versions stay as they are. */
  const resetDefinition = async () => {
    busy.value = true;
    try {
      const role = await api.resetRoleDefinition(currentId.value!);
      roles.value = roles.value.map((entry) => (entry.id === role.id ? role : entry));
      editDefinition(role);
    } finally {
      busy.value = false;
    }
  };
  /** Deletes a custom role and opens the first one left. */
  const remove = async () => {
    const id = currentId.value;
    if (!id) return;
    busy.value = true;
    try {
      await api.deleteRole(id);
      roles.value = roles.value.filter((role) => role.id !== id);
      const next = roles.value[0]?.id;
      if (next) await select(next);
    } finally {
      busy.value = false;
    }
  };
  const view = async (version: number) => {
    viewing.value = await api.roleVersion(currentId.value!, version);
  };
  const stopViewing = () => {
    viewing.value = undefined;
  };

  return {
    ...{ roles, currentId, current, versions, draft, viewing, busy, dirty, creating, newRole, definition, definitionDirty, options },
    ...{ load, select, save, reset, restore, view, stopViewing, startNew, cancelNew, create, saveDefinition, resetDefinition, remove },
  };
});
