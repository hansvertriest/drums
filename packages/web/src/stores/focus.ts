import type { Focus } from '@drums/protocol';
import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { useArtifacts } from './artifacts';
import { useSheet } from './sheet';

const keyOf = ({ artifact, version }: Focus) => `${artifact}/${version}`;

/** What goes along with a message: what is in the side sheet, until the user removes it. */
export const useFocus = defineStore('focus', () => {
  const artifacts = useArtifacts();
  const sheet = useSheet();
  /** Removing it holds for what is on screen now. Looking at something else brings the chip back. */
  const removed = ref<string>();

  /** What the side sheet shows: an artifact at the version on screen, or the branch map at its latest. */
  const onStage = computed<Focus | undefined>(() => {
    const map = sheet.branchMap;
    const latest = map?.versions.at(-1)?.version;
    if (sheet.top?.kind === 'map') return map && latest !== undefined ? { artifact: map.id, version: latest } : undefined;
    const artifact = artifacts.currentId;
    const version = artifacts.viewing;
    return artifact !== undefined && version !== undefined ? { artifact, version } : undefined;
  });
  const focus = computed(() => (onStage.value && keyOf(onStage.value) !== removed.value ? onStage.value : undefined));

  const remove = () => {
    removed.value = onStage.value && keyOf(onStage.value);
  };

  return { focus, remove };
});
