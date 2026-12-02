import type { PostStore } from '@drums/core';
import { Post, Step } from '@drums/protocol';
import type { createPaths } from './paths.js';
import { createSequence } from './sequence.js';

export function createPostStore(paths: ReturnType<typeof createPaths>): PostStore {
  const posts = (workspace: string) => createSequence(() => paths.posts(workspace), Post);
  const steps = (workspace: string) => createSequence(() => paths.steps(workspace), Step);

  return {
    appendPost: (workspace, draft) => posts(workspace).append(draft as never),
    listPosts: (workspace) => posts(workspace).list(),
    appendStep: (workspace, draft) => steps(workspace).append(draft as never),
    listSteps: (workspace) => steps(workspace).list(),
  };
}
