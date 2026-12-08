import { z } from 'zod';
import { AgentId, RoleId } from './ids.js';
import { TaskId } from './task.js';

const Count = z.number().int().nonnegative();

/** What one turn cost, as the backend reports it. An estimate, not a bill. */
export const TurnUsage = z.object({
  costUsd: z.number().nonnegative(),
  inputTokens: Count,
  outputTokens: Count,
  cacheReadTokens: Count,
  cacheCreationTokens: Count,
  durationMs: Count,
  numTurns: Count,
});
export type TurnUsage = z.infer<typeof TurnUsage>;

/** `limited`: the account's usage limit stopped it. `ceiling`: it reached the model calls its task allows. */
export const TurnOutcome = z.enum(['success', 'error', 'stopped', 'limited', 'ceiling']);
export type TurnOutcome = z.infer<typeof TurnOutcome>;

/** One finished turn of one agent: the raw material of every metric. */
export const TurnRecord = z.object({
  seq: z.number().int().positive(),
  agent: AgentId,
  role: RoleId,
  startedAt: z.iso.datetime(),
  endedAt: z.iso.datetime(),
  outcome: TurnOutcome,
  /** For a limited turn: when the limit resets, if known. */
  until: z.iso.datetime().optional(),
  /** Absent when the backend could not say, e.g. for an interrupted turn. */
  usage: TurnUsage.optional(),
  /** The task the agent worked on, if it was started for one. */
  task: TaskId.optional(),
  /** The version of its role's approach the agent ran with. */
  promptVersion: z.number().int().nonnegative().optional(),
  /** The strategy version its workspace ran. */
  strategy: z.object({ id: z.string().min(1), version: z.number().int().nonnegative() }).optional(),
});
export type TurnRecord = z.infer<typeof TurnRecord>;
export type TurnDraft = Omit<TurnRecord, 'seq'>;
