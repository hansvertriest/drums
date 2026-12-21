import type { HubEvent, ShelfEntry, VersionNumber } from '@drums/protocol';
import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { api } from '../api/client';
import { useHubStream } from './hub-stream';

/** Bursts of changes (a busy workspace) come down to one fetch. */
const REFRESH_MS = 250;

/**
 * The review shelf as the browser holds it: what the server's `review-shelf` says waits, kept live from the hub
 * stream. The blue "new" dots on artifacts and workspaces read this too (rule r3), so they agree with the shelf
 * on every device. Marking seen goes through the server; the entry leaves at once.
 */
/** @mechanic review-shelf */
export const useReviewShelf = defineStore('review-shelf', () => {
  const hubStream = useHubStream();
  const entries = ref<ShelfEntry[]>([]);
  const loaded = ref(false);

  const key = (workspace: string, artifact: string) => `${workspace}/${artifact}`;
  const waiting = computed(() => new Map(entries.value.map((entry) => [key(entry.workspace, entry.artifact), entry])));
  /** How many entries wait in each workspace. */
  const counts = computed(() => {
    const byWorkspace = new Map<string, number>();
    for (const entry of entries.value) byWorkspace.set(entry.workspace, (byWorkspace.get(entry.workspace) ?? 0) + 1);
    return byWorkspace;
  });

  /**
   * The highest version seen per artifact, as far as this page knows. A fetch that started before a mark answers
   * with the list from before it: filtered through this, a seen entry can't come back.
   */
  const seenUpTo = new Map<string, VersionNumber>();
  const unseen = (entry: ShelfEntry) => entry.version > (seenUpTo.get(key(entry.workspace, entry.artifact)) ?? 0);

  const refresh = async () => {
    entries.value = (await api.reviewShelf()).filter(unseen);
    loaded.value = true;
  };

  let timer: ReturnType<typeof setTimeout> | undefined;
  const scheduleRefresh = () => {
    timer ??= setTimeout(() => {
      timer = undefined;
      // A failed refresh stays quiet: the next change or reconnect tries again.
      void refresh().catch(() => undefined);
    }, REFRESH_MS);
  };

  const drop = (workspace: string, artifact: string, upTo: VersionNumber) => {
    const at = key(workspace, artifact);
    seenUpTo.set(at, Math.max(seenUpTo.get(at) ?? 0, upTo));
    entries.value = entries.value.filter((entry) => !(entry.workspace === workspace && entry.artifact === artifact && entry.version <= upTo));
  };

  const onEvent = (event: HubEvent) => {
    if (event.type === 'artifact.seen') drop(event.workspace, event.artifact, event.version);
    else if (event.type === 'artifact.version' || event.type === 'workspaces.changed') scheduleRefresh();
  };

  let unfollow: (() => void) | undefined;
  /** Load the shelf and keep it live. Once per page; `stop` ends it. */
  const start = () => {
    if (unfollow) return;
    const load = () => void refresh().catch(() => undefined);
    unfollow = hubStream.follow({ onEvent, onConnect: load });
    load();
  };
  const stop = () => {
    unfollow?.();
    unfollow = undefined;
    clearTimeout(timer);
    timer = undefined;
  };

  /** The user has seen this version: off the shelf here at once, and on every device once the server says so. */
  const markSeen = async (workspace: string, artifact: string, version: VersionNumber) => {
    drop(workspace, artifact, version);
    await api.markSeen(workspace, artifact, version);
  };

  return {
    entries,
    loaded,
    /** The entry waiting for this artifact, if any. */
    entryFor: (workspace: string, artifact: string) => waiting.value.get(key(workspace, artifact)),
    countIn: (workspace: string) => counts.value.get(workspace) ?? 0,
    refresh,
    start,
    stop,
    onEvent,
    markSeen,
  };
});
