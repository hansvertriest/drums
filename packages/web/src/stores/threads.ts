import type { PermissionRequest, Post, Step, WorkspaceId } from '@drums/protocol';
import { defineStore } from 'pinia';
import { ref } from 'vue';
import type { LiveModuleFactory } from '../live/registry';

/** A list keyed by `seq`: an event that arrives twice, or after a reload, lands once. True if it was new. */
function upsert<T extends { seq: number }>(list: T[], item: T): boolean {
  if (list.some((entry) => entry.seq === item.seq)) return false;
  list.push(item);
  return true;
}

export const useThreads = defineStore('threads', () => {
  const posts = ref<Post[]>([]);
  const steps = ref<Step[]>([]);
  const permissions = ref<PermissionRequest[]>([]);
  /** The workspace these posts were loaded for. It changes with them, not with the open workspace, so their image URLs never mix two ids. */
  const workspace = ref<WorkspaceId>();

  const load = (nextPosts: Post[], nextSteps: Step[], nextPermissions: PermissionRequest[] = [], nextWorkspace?: WorkspaceId) => {
    workspace.value = nextWorkspace;
    posts.value = nextPosts;
    steps.value = nextSteps;
    permissions.value = nextPermissions;
  };

  const setPermission = (request: PermissionRequest) => {
    const index = permissions.value.findIndex((entry) => entry.id === request.id);
    if (index < 0) permissions.value.push(request);
    else permissions.value[index] = request;
  };

  return {
    posts,
    steps,
    permissions,
    workspace,
    load,
    setPermission,
    addPost: (post: Post) => upsert(posts.value, post),
    addStep: (step: Step) => void upsert(steps.value, step),
  };
});

export const threadsLive: LiveModuleFactory = () => {
  const threads = useThreads();
  return {
    handlers: {
      'agent.step': (event) => threads.addStep(event.step),
      'post.created': (event) => void threads.addPost(event.post),
      // A post still being written: only voice conversation reads it out, and the thread waits for the post itself.
      'post.drafting': () => {},
      'permission.changed': (event) => threads.setPermission(event.request),
    },
    load: (state) => threads.load(state.posts, state.steps, state.workspace.permissions, state.workspace.id),
  };
};
