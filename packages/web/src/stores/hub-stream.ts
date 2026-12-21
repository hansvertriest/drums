import { defineStore } from 'pinia';
import { subscribeHub, type HubHandlers } from '../api/hub-live';

/** One hub connection for every follower: the tabs and Mission Control both listen to it. It closes with its last follower. */
export const useHubStream = defineStore('hub-stream', () => {
  const followers = new Set<HubHandlers>();
  let unsubscribe: (() => void) | undefined;

  /** Follow the hub stream. Returns how to stop. Without `EventSource` (tests), nothing comes. */
  const follow = (handlers: HubHandlers): (() => void) => {
    followers.add(handlers);
    if (!unsubscribe && typeof EventSource !== 'undefined') {
      unsubscribe = subscribeHub({
        onEvent: (event) => followers.forEach((f) => f.onEvent(event)),
        onConnect: () => followers.forEach((f) => f.onConnect()),
      });
    }
    return () => {
      followers.delete(handlers);
      if (followers.size === 0) {
        unsubscribe?.();
        unsubscribe = undefined;
      }
    };
  };

  return { follow };
});
