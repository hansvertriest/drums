import type { PermissionRequest, Post, Step } from '@drums/protocol';
import { defineStore } from 'pinia';
import { ref } from 'vue';
import type { LiveModuleFactory } from '../live/registry';
import { useUi } from './ui';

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

  const load = (nextPosts: Post[], nextSteps: Step[], nextPermissions: PermissionRequest[] = []) => {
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
    load,
    setPermission,
    addPost: (post: Post) => upsert(posts.value, post),
    addStep: (step: Step) => void upsert(steps.value, step),
  };
});

/** What an agent wrote, as opposed to what the user sent it or another agent handed it. */
const isAgentPost = (post: Post) => post.kind !== 'message' && post.kind !== 'feedback' && !(post.kind === 'handover' && post.direction === 'received');

export const threadsLive: LiveModuleFactory = () => {
  const threads = useThreads();
  const ui = useUi();
  return {
    handlers: {
      'agent.step': (event) => threads.addStep(event.step),
      'post.created': (event) => {
        if (threads.addPost(event.post) && isAgentPost(event.post)) ui.noteAgentPost();
      },
      'permission.changed': (event) => threads.setPermission(event.request),
    },
    load: (state) => threads.load(state.posts, state.steps, state.workspace.permissions),
  };
};
