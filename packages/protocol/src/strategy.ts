import { z } from 'zod';
import { TaskSize } from './task.js';
import { Autonomy, Budget } from './workspace.js';

/** A strategy's id: also its folder name under the drums home. */
export const StrategyId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/, 'Use lowercase letters, digits and dashes.');
export type StrategyId = z.infer<typeof StrategyId>;

/**
 * How often reviews happen: `end`, one review of the whole job at the end; `risky`, after each risky step;
 * `milestone`, after each milestone of the plan. It goes into the playbook, and the orchestrator follows it.
 */
export const ReviewPolicy = z.enum(['end', 'risky', 'milestone']);
export type ReviewPolicy = z.infer<typeof ReviewPolicy>;

/** What drums enforces for a workspace running the strategy (the playbook is what the orchestrator follows). */
export const StrategySettings = z.object({
  autonomy: Autonomy,
  reviews: ReviewPolicy,
  /** Overrides the configured number of tasks that run at once. */
  maxParallel: z.number().int().positive().optional(),
  /** The size a delegated task gets when the orchestrator gives none. */
  taskSize: TaskSize,
  /** The budget a workspace gets unless it sets its own. */
  budget: Budget.optional(),
});
export type StrategySettings = z.infer<typeof StrategySettings>;

export const MAX_PLAYBOOK_LENGTH = 20_000;
export const MAX_WHEN_TO_USE_LENGTH = 160;

/** What one version says. Version 0 is a built-in's code; saved versions count up from 1 and are never rewritten. */
export const StrategyDraft = z.object({
  name: z.string().trim().min(1).max(80),
  /** One line for people: what goals the strategy is for. Shown in Settings and when picking one. */
  whenToUse: z.string().trim().min(1).max(MAX_WHEN_TO_USE_LENGTH),
  playbook: z.string().trim().min(1).max(MAX_PLAYBOOK_LENGTH),
  settings: StrategySettings,
});
export type StrategyDraft = z.infer<typeof StrategyDraft>;

export const StrategyVersion = StrategyDraft.extend({
  version: z.number().int().nonnegative(),
  savedAt: z.iso.datetime(),
  /** Where it came from when not typed in Settings, such as a retrospective. */
  source: z.string().optional(),
});
export type StrategyVersion = z.infer<typeof StrategyVersion>;

/** The built-in strategy a new orchestrated workspace runs unless another is picked. */
export const DEFAULT_STRATEGY = 'lean-build';
/** The hidden built-in from before strategies: kept for the workspaces pinned to it, never offered. */
export const LEGACY_STRATEGY = 'default';

export const Strategy = z.object({
  id: StrategyId,
  builtIn: z.boolean(),
  /** A built-in kept only for the workspaces pinned to it: not listed, not offered. */
  hidden: z.boolean().optional(),
  /** Deleted by the user: not listed, but its versions stay readable for the workspaces that ran them. */
  deleted: z.boolean().optional(),
  /** The version new workspaces get. */
  current: z.number().int().nonnegative(),
  /** Oldest first. A built-in's starts with version 0. */
  versions: z.array(StrategyVersion),
});
export type Strategy = z.infer<typeof Strategy>;
export const StrategyList = z.array(Strategy);
export type StrategyList = z.infer<typeof StrategyList>;

/** `POST /api/strategies`. Without an id, one is made from the name. */
export const CreateStrategyRequest = StrategyDraft.extend({ id: StrategyId.optional() });
export type CreateStrategyRequest = z.infer<typeof CreateStrategyRequest>;
