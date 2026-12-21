import type { ArtifactStore } from './artifact-store.js';
import type { DecisionStore } from './decision-store.js';
import type { ImageStore } from './image-store.js';
import type { PostStore } from './post-store.js';
import type { ProposalStore } from './proposal-store.js';
import type { SeenStore } from './seen-store.js';
import type { StatusStore } from './status-store.js';
import type { TaskStore } from './task-store.js';
import type { ToldStore } from './told-store.js';
import type { TurnStore } from './turn-store.js';
import type { WorkspaceStore } from './workspace-store.js';

export type { ArtifactStore, DecisionStore, ImageStore, PostStore, ProposalStore, SeenStore, StatusStore, TaskStore, ToldStore, TurnStore, WorkspaceStore };

/**
 * All state drums keeps: one port per concept. Files today (spec §8), and all a database would need to implement.
 * Services take only the ports they use; only the composition root needs the whole of it.
 */
export type Store = WorkspaceStore & PostStore & ArtifactStore & ImageStore & TurnStore & TaskStore & StatusStore & DecisionStore & ProposalStore & ToldStore & SeenStore;
