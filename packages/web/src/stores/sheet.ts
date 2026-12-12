import type { AgentId, ArtifactId, VersionNumber } from '@drums/protocol';
import { defineStore } from 'pinia';
import { computed, ref, watch } from 'vue';
import type { LiveModuleFactory } from '../live/registry';
import { useArtifacts } from './artifacts';

/** What the side sheet can show (spec §2). */
export type SheetLayer = { kind: 'artifact'; id: ArtifactId } | { kind: 'map' } | { kind: 'all' } | { kind: 'told'; agent: AgentId };

/**
 * The side sheet and its Esc stack. The top layer is on screen; Esc takes it off and shows the
 * one below, down to the timeline. `artifacts.currentId` follows the top layer: it is the
 * artifact on screen, or none while the map or the list is.
 */
export const useSheet = defineStore('sheet', () => {
  const artifacts = useArtifacts();
  const layers = ref<SheetLayer[]>([]);
  /** ⤢: the sheet takes the page and the timeline shrinks to a rail. */
  const expanded = ref(false);
  /** The map has been on screen once: its frame stays alive from then on, so it keeps its state. */
  const mapStarted = ref(false);

  const top = computed(() => layers.value.at(-1));
  const isOpen = computed(() => top.value !== undefined);
  const branchMap = computed(() => artifacts.shown.find((artifact) => artifact.renderer === 'branch-map'));

  /** The artifact `artifacts.currentId` should be, given the top layer. */
  const expected = computed(() => (top.value?.kind === 'artifact' ? top.value.id : undefined));
  const sync = () => {
    if (artifacts.currentId !== expected.value) {
      if (expected.value === undefined) artifacts.close();
      else artifacts.currentId = expected.value;
    }
    if (!isOpen.value) expanded.value = false;
  };

  const push = (layer: SheetLayer) => {
    layers.value = [...layers.value, layer];
    if (layer.kind === 'map') mapStarted.value = true;
    sync();
  };

  /** Another artifact replaces the one on top; over the map or the list it goes on the stack. */
  const openArtifact = (id: ArtifactId, version?: VersionNumber) => {
    if (id === branchMap.value?.id) {
      openMap();
      return;
    }
    const layer = { kind: 'artifact', id } as const;
    // The layer first, so the store's change below is the one this sheet expects.
    if (top.value?.kind === 'artifact') layers.value = [...layers.value.slice(0, -1), layer];
    else layers.value = [...layers.value, layer];
    artifacts.open(id, version);
    sync();
  };

  const openMap = () => {
    if (top.value?.kind !== 'map') push({ kind: 'map' });
  };
  const openAll = () => {
    if (top.value?.kind !== 'all') push({ kind: 'all' });
  };
  /** What an agent was told: replaces another agent's on top. */
  const openTold = (agent: AgentId) => {
    if (top.value?.kind === 'told') layers.value = [...layers.value.slice(0, -1), { kind: 'told', agent }];
    else push({ kind: 'told', agent });
  };
  /** `m` and the pill: the map on top goes, anything else gets it on top. */
  const toggleMap = () => (top.value?.kind === 'map' ? back() : openMap());
  const toggleAll = () => (top.value?.kind === 'all' ? back() : openAll());

  /** Esc: one step back. Says whether there was a step to take. */
  const back = (): boolean => {
    if (!isOpen.value) return false;
    layers.value = layers.value.slice(0, -1);
    sync();
    return true;
  };

  /** ✕: the sheet closes, whatever is stacked in it. */
  const close = () => {
    layers.value = [];
    sync();
  };

  const reset = () => {
    layers.value = [];
    expanded.value = false;
    mapStarted.value = false;
  };

  /**
   * The artifact store changes the open artifact by itself too: an archived one closes, a new
   * version from the agent you watch comes forward, the last tabs come back on a reload.
   */
  watch(
    () => artifacts.currentId,
    (id) => {
      if (id === expected.value) return;
      if (id === undefined) {
        layers.value = layers.value.filter((layer) => layer.kind !== 'artifact' || layer.id !== expected.value);
        sync();
      } else if (id === branchMap.value?.id) {
        // A new map version would pull the map over what you read; the map has its own way in.
        sync();
      } else openArtifact(id, artifacts.viewing);
    },
    { flush: 'sync' },
  );

  return { layers, top, isOpen, expanded, mapStarted, branchMap, openArtifact, openMap, openAll, openTold, toggleMap, toggleAll, back, close, reset };
});

export const sheetLive: LiveModuleFactory = () => {
  const sheet = useSheet();
  return { handlers: {}, reset: () => sheet.reset() };
};
