import type { StrategyDraft, StrategyId, StrategyVersion } from '@drums/protocol';

/** What is stored of a strategy: its saved versions (1 and up) and which one is current. Built-ins' version 0 is code. */
export interface StoredStrategy {
  id: StrategyId;
  /** 0 means a built-in's own version. */
  current: number;
  deleted?: boolean;
  versions: StrategyVersion[];
}

/**
 * Strategies, kept for all workspaces: custom ones and saved versions of built-ins. Saved versions are
 * immutable and count up from 1.
 */
export interface Strategies {
  list(): Promise<StoredStrategy[]>;
  get(id: StrategyId): Promise<StoredStrategy | undefined>;
  /** Stores a new version and makes it current. `source` says where it came from, such as a retrospective. */
  save(id: StrategyId, draft: StrategyDraft, source?: string): Promise<number>;
  /** Hidden from lists; its versions stay readable. */
  remove(id: StrategyId): Promise<void>;
  /** Back to the built-in version 0. The saved versions stay. */
  reset(id: StrategyId): Promise<void>;
}
