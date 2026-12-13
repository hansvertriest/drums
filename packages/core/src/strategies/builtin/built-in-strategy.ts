/** @mechanic strategies */
import type { StrategyDraft, StrategyId } from '@drums/protocol';

/** A strategy that ships with drums: its version 0. Add one: a file in this folder and a line in `registry.ts`. */
export interface BuiltInStrategy extends StrategyDraft {
  id: StrategyId;
  /** Kept only so workspaces pinned to it still run it: never listed or suggested. */
  hidden?: boolean;
}
