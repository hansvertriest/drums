import type { Store } from '../ports/store.js';
import { createMemoryArtifactStore } from './memory-store/artifacts.js';
import { createMemoryImageStore } from './memory-store/images.js';
import { createMemoryDecisionStore } from './memory-store/decisions.js';
import { createMemoryPostStore } from './memory-store/posts.js';
import { createMemoryProposalStore } from './memory-store/proposals.js';
import { createMemorySeenStore } from './memory-store/seen.js';
import { createMemoryStatusStore } from './memory-store/status.js';
import { createMemoryTaskStore } from './memory-store/tasks.js';
import { createMemoryToldStore } from './memory-store/told.js';
import { createMemoryTurnStore } from './memory-store/turns.js';
import { createMemoryWorkspaceStore } from './memory-store/workspaces.js';

/** The `Store` port without files, for core's tests: one part per concept, spread together. */
export function createMemoryStore(): Store {
  return {
    ...createMemoryWorkspaceStore(),
    ...createMemoryPostStore(),
    ...createMemoryArtifactStore(),
    ...createMemoryImageStore(),
    ...createMemoryTurnStore(),
    ...createMemoryTaskStore(),
    ...createMemoryStatusStore(),
    ...createMemoryDecisionStore(),
    ...createMemoryProposalStore(),
    ...createMemoryToldStore(),
    ...createMemorySeenStore(),
  };
}
