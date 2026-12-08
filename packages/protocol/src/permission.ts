import { z } from 'zod';
import { AgentId, RoleId } from './ids.js';

export const PermissionDecision = z.enum(['allow', 'deny']);
export type PermissionDecision = z.infer<typeof PermissionDecision>;

/** `expired`: nobody can answer it any more, because the turn or the session it belonged to ended. */
export const PermissionStatus = z.enum(['pending', 'allowed', 'denied', 'expired']);
export type PermissionStatus = z.infer<typeof PermissionStatus>;

/** A call an agent may only make with the user's say-so: an allow/deny row in its thread. */
export const PermissionRequest = z.object({
  id: z.string().min(1).max(200),
  agent: AgentId,
  tool: z.string(),
  /** One sentence: what it wants to do. */
  title: z.string(),
  /** The call itself, such as the command. */
  detail: z.string(),
  at: z.iso.datetime(),
  status: PermissionStatus,
  /** Set when this asks to hand over to a role. No session waits on such a row: drums itself acts on the answer. */
  handover: z.object({ role: RoleId }).optional(),
  /**
   * Set when the orchestrator needs the user's OK before going on (from autonomy level 2 down): for its plan,
   * or for one delegation. No session waits on such a row, and it outlives turns: the orchestrator acts on the answer.
   */
  gate: z.discriminatedUnion('kind', [
    /** `steps`: the tasks the plan means to delegate, kept so a retrospective can hold the plan against what ran. */
    z.object({ kind: z.literal('plan'), steps: z.array(z.object({ title: z.string(), role: RoleId })).optional() }),
    z.object({ kind: z.literal('delegate'), role: RoleId, title: z.string() }),
  ]).optional(),
});
export type PermissionRequest = z.infer<typeof PermissionRequest>;
