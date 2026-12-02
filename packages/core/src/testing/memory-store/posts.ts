import type { Post, Step } from '@drums/protocol';
import type { PostStore } from '../../ports/store.js';
import { clone } from './clone.js';

export function createMemoryPostStore(): PostStore {
  const posts = new Map<string, Post[]>();
  const steps = new Map<string, Step[]>();
  return {
    async appendPost(workspace, draft) {
      const list = posts.get(workspace) ?? [];
      const post = { ...draft, seq: list.length + 1 } as Post;
      posts.set(workspace, [...list, post]);
      return clone(post);
    },
    listPosts: async (workspace) => clone(posts.get(workspace) ?? []),
    async appendStep(workspace, draft) {
      const list = steps.get(workspace) ?? [];
      const step = { ...draft, seq: list.length + 1 } as Step;
      steps.set(workspace, [...list, step]);
      return clone(step);
    },
    listSteps: async (workspace) => clone(steps.get(workspace) ?? []),
  };
}
