import type { Store } from '@drums/core';
import { createArtifactStore } from './artifacts.js';
import { createDecisionStore } from './decisions.js';
import { createImageStore } from './images.js';
import { createPaths } from './paths.js';
import { createPostStore } from './posts.js';
import { createProposalStore } from './proposals.js';
import { createSeenStore } from './seen.js';
import { createStatusStore } from './status.js';
import { createTaskStore } from './tasks.js';
import { createToldStore } from './told.js';
import { createTurnStore } from './turns.js';
import { createWorkspaceStore } from './workspaces.js';

/** The `Store` port on files, per spec §8: one part per concept, spread together. */
export function createFsStore(workspacesRoot: string): Store {
  const paths = createPaths(workspacesRoot);
  return {
    ...createWorkspaceStore(workspacesRoot, paths),
    ...createPostStore(paths),
    ...createArtifactStore(paths),
    ...createImageStore(paths),
    ...createTurnStore(paths),
    ...createTaskStore(paths),
    ...createStatusStore(paths),
    ...createDecisionStore(paths),
    ...createProposalStore(paths),
    ...createToldStore(paths),
    ...createSeenStore(paths),
  };
}
