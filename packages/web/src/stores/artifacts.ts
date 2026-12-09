import type { Artifact, ArtifactId, VersionNumber, VersionResponse } from '@drums/protocol';
import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import type { LiveModuleFactory } from '../live/registry';
import { useAgents } from './agents';

const versionKey = (id: ArtifactId, version: VersionNumber) => `${id}/${version}`;

/** Which version of an artifact is on screen; absent means it follows the latest. */
export const useArtifacts = defineStore('artifacts', () => {
  const artifacts = ref<Artifact[]>([]);
  /** The artifact open beside the timeline; none means it is closed. */
  const currentId = ref<ArtifactId>();
  const pinned = ref<Record<ArtifactId, VersionNumber>>({});
  /** Versions are immutable, so what has been loaded stays good. */
  const contents = ref<Record<string, VersionResponse>>({});

  const shown = computed(() => artifacts.value.filter((artifact) => !artifact.archived));
  const current = computed(() => artifacts.value.find((artifact) => artifact.id === currentId.value));
  const latest = computed(() => current.value?.versions.at(-1)?.version);
  const viewing = computed(() => {
    const id = currentId.value;
    return id === undefined ? undefined : (pinned.value[id] ?? latest.value);
  });
  const isLatest = computed(() => viewing.value === latest.value);
  const content = computed(() =>
    currentId.value !== undefined && viewing.value !== undefined
      ? contents.value[versionKey(currentId.value, viewing.value)]
      : undefined,
  );

  const open = (id: ArtifactId, version?: VersionNumber) => {
    currentId.value = id;
    const next = { ...pinned.value };
    const newest = artifacts.value.find((artifact) => artifact.id === id)?.versions.at(-1)?.version;
    if (version === undefined || version === newest) delete next[id];
    else next[id] = version;
    pinned.value = next;
  };

  const close = () => {
    currentId.value = undefined;
  };

  /** What was open stays open if it is still there; nothing opens by itself. */
  const load = (next: Artifact[]) => {
    artifacts.value = next;
    if (!shown.value.some((artifact) => artifact.id === currentId.value)) currentId.value = undefined;
  };

  const replace = (artifact: Artifact) => {
    const index = artifacts.value.findIndex((a) => a.id === artifact.id);
    if (index < 0) return;
    const next = [...artifacts.value];
    next[index] = artifact;
    if (artifact.archived && artifact.id === currentId.value) currentId.value = undefined;
    artifacts.value = next;
  };

  const reset = () => {
    artifacts.value = [];
    currentId.value = undefined;
    pinned.value = {};
    contents.value = {};
  };

  /**
   * A new version replaces the one on screen, unless the user is reading an older one of that
   * artifact. With `bringForward` it also takes the open view from another artifact; agents the
   * user isn't watching shouldn't pull the page out from under them. Nothing opens by itself.
   */
  const addVersion = (artifact: Artifact, bringForward = true) => {
    const index = artifacts.value.findIndex((a) => a.id === artifact.id);
    if (index < 0) artifacts.value.push(artifact);
    else artifacts.value[index] = artifact;
    if (currentId.value !== undefined && bringForward && pinned.value[artifact.id] === undefined) currentId.value = artifact.id;
  };

  const titleOf = (id: ArtifactId) => artifacts.value.find((artifact) => artifact.id === id)?.title ?? id;

  const setContent = (id: ArtifactId, response: VersionResponse) => {
    contents.value[versionKey(id, response.version.version)] = response;
  };

  return { artifacts, shown, currentId, current, latest, viewing, isLatest, content, open, close, load, replace, reset, addVersion, titleOf, setContent };
});

export const artifactsLive: LiveModuleFactory = () => {
  const artifacts = useArtifacts();
  const agents = useAgents();
  return {
    handlers: {
      'artifact.version': (event) => artifacts.addVersion(event.artifact, event.artifact.versions.at(-1)?.by === agents.current?.id),
      'artifact.archived': (event) => artifacts.replace(event.artifact),
    },
    load: (state) => artifacts.load(state.artifacts),
    reset: () => artifacts.reset(),
  };
};
