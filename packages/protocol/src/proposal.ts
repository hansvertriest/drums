import { z } from 'zod';
import { AgentId, RoleId } from './ids.js';
import { StrategyDraft, StrategyId, StrategySettings } from './strategy.js';

export const ProposalId = z.string().regex(/^p\d+$/);
export type ProposalId = z.infer<typeof ProposalId>;

/** What a proposal would change: a strategy, a new strategy, or a role's approach. */
export const ProposalTarget = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('strategy'), id: StrategyId }),
  z.object({ kind: z.literal('new-strategy') }),
  z.object({ kind: z.literal('role'), id: RoleId }),
]);
export type ProposalTarget = z.infer<typeof ProposalTarget>;

/**
 * The change: for a strategy, a new playbook (`text`) and/or settings that replace the named ones; for a new
 * strategy, all of it; for a role, its new approach (`text`).
 */
export const ProposalChange = z.object({
  text: z.string().trim().min(1).max(20_000).optional(),
  settings: StrategySettings.partial().optional(),
  /** New strategy only. */
  name: StrategyDraft.shape.name.optional(),
  whenToUse: StrategyDraft.shape.whenToUse.optional(),
});
export type ProposalChange = z.infer<typeof ProposalChange>;

/**
 * - `proposed`: waiting for the user's sent answer.
 * - `applied`: saved as a new version (`result`), from the user's sent "apply".
 * - `skipped`: the user sent anything but "apply".
 * - `stale`: its target changed since it was proposed, so it no longer says what it would do.
 */
export const ProposalStatus = z.enum(['proposed', 'applied', 'skipped', 'stale']);
export type ProposalStatus = z.infer<typeof ProposalStatus>;

/** A change to a strategy or role prompt, proposed from a retrospective. drums applies it only from the user's sent answer. */
export const Proposal = z.object({
  id: ProposalId,
  by: AgentId,
  at: z.iso.datetime(),
  target: ProposalTarget,
  /** The target's current version when proposed. None for a new strategy. */
  base: z.number().int().nonnegative().optional(),
  change: ProposalChange,
  reason: z.string().min(1),
  status: ProposalStatus,
  /** Applied: what it made, such as `lean-build v3` or `coder v2`. */
  result: z.string().optional(),
});
export type Proposal = z.infer<typeof Proposal>;
export type ProposalDraft = Omit<Proposal, 'id'>;

/** The control name a retrospective artifact uses for a proposal. Its value "apply" applies it; anything else skips it. */
export const proposalControl = (id: ProposalId) => `proposal-${id}`;
