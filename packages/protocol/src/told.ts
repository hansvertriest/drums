import { z } from 'zod';
import { AgentId } from './ids.js';

/**
 * What a recorded part is: the system prompt's own parts (`prompt`, `tool`), the overview's sections, the model
 * rules, a message wrapper, a nudge, or text that is the message itself (`user`, or `message` for drums' own words).
 */
export const ToldKind = z.enum(['prompt', 'tool', 'overview', 'model-rules', 'wrapper', 'nudge', 'user', 'message']);
export type ToldKind = z.infer<typeof ToldKind>;

/** One labelled part of what drums sent an agent, keyed on the same ids as the prompt anatomy. */
export const ToldPart = z.object({
  id: z.string().min(1),
  title: z.string(),
  kind: ToldKind,
  text: z.string(),
  /** Characters / 4. */
  approxTokens: z.number().int().nonnegative(),
  /** False: switched off in this workspace, so it was left out of this turn. */
  sent: z.boolean(),
  /** Whether a per-workspace switch can leave it out. */
  switchable: z.boolean().optional(),
});
export type ToldPart = z.infer<typeof ToldPart>;

/** `start`: a session opened, with its system prompt. `message`: drums sent it a message. `nudge`: the end-of-turn checks did. */
export const ToldTurnKind = z.enum(['start', 'message', 'nudge']);
export type ToldTurnKind = z.infer<typeof ToldTurnKind>;

export const ToldTurn = z.object({
  /** Counts up per agent, over every turn ever recorded, so it stays the same as older ones are dropped. */
  seq: z.number().int().positive(),
  at: z.iso.datetime(),
  kind: ToldTurnKind,
  parts: z.array(ToldPart),
  /** Of the parts sent. */
  approxTokens: z.number().int().nonnegative(),
});
export type ToldTurn = z.infer<typeof ToldTurn>;

/** `GET /api/workspaces/:ws/agents/:a/told`: the latest turns, oldest first. */
export const ToldTurns = z.object({ agent: AgentId, turns: z.array(ToldTurn) });
export type ToldTurns = z.infer<typeof ToldTurns>;

/** `GET|PUT /api/workspaces/:ws/switches`: the per-turn blocks this workspace leaves out, by id. */
export const BlockSwitches = z.object({ off: z.array(z.string()) });
export type BlockSwitches = z.infer<typeof BlockSwitches>;

/** Overview sections drums' own flow needs, so they can't be switched off: the agent must know the goal, who it is and its branch. */
export const FIXED_BLOCKS: readonly string[] = ['overview:goal', 'overview:you', 'overview:branch'];

/** What switching a block off costs, for those whose loss isn't obvious: shown under the block's switch. */
export const BLOCK_CAUTIONS: Readonly<Record<string, string>> = {
  'overview:roles': 'Agents use this to hand work over.',
  'nudge:uncommitted-changes': 'Agents may leave work uncommitted.',
};

/** `PUT /api/workspaces/:ws/switches`: one block on or off. */
export const SetBlockSwitch = z.object({ id: z.string().min(1), on: z.boolean() });
export type SetBlockSwitch = z.infer<typeof SetBlockSwitch>;
