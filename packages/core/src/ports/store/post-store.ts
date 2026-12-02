import type { Post, PostDraft, Step, StepDraft, WorkspaceId } from '@drums/protocol';

/** The feed of a workspace: its posts, and the steps agents take between them. Append-only. */
export interface PostStore {
  /** Gives the post the next place in the feed. */
  appendPost(workspace: WorkspaceId, post: PostDraft): Promise<Post>;
  listPosts(workspace: WorkspaceId): Promise<Post[]>;

  appendStep(workspace: WorkspaceId, step: StepDraft): Promise<Step>;
  listSteps(workspace: WorkspaceId): Promise<Step[]>;
}
