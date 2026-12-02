import { z } from 'zod';
import { AgentId } from './ids.js';
import { TaskId } from './task.js';

/** A choice the orchestrator made on its own, with why: what you read to follow it, and what it reads after a fresh start. */
export const Decision = z.object({
  seq: z.number().int().positive(),
  agent: AgentId,
  at: z.iso.datetime(),
  decision: z.string().min(1),
  reason: z.string().min(1),
  /** The task it is about, if one. */
  task: TaskId.optional(),
});
export type Decision = z.infer<typeof Decision>;
export type DecisionDraft = Omit<Decision, 'seq'>;
