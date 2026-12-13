import { z } from 'zod';
import { AgentId, RoleId } from './ids.js';
import { TaskId } from './task.js';

export const AgentStatus = z.enum(['running', 'input', 'review', 'idle']);
export type AgentStatus = z.infer<typeof AgentStatus>;

/**
 * @entity agent
 * @holds One agent in a workspace: its role, name, status, session, and the task it was started for.
 * @invariant `name` is not empty.
 */
export const Agent = z.object({
  id: AgentId,
  role: RoleId,
  name: z.string().min(1),
  status: AgentStatus,
  /** Stored so the agent can resume; absent until the backend reports one. */
  sessionId: z.string().min(1).optional(),
  /** Closed by the user: no tab and no session, but kept so its posts still name it. */
  closed: z.boolean().optional(),
  /** Reopened after its task finished, for follow-up questions: it closes again by itself when its turn ends. */
  reopened: z.boolean().optional(),
  /** The task it was started for. Such an agent works on that task only. */
  task: TaskId.optional(),
  /** The agent that delegated that task. */
  parent: AgentId.optional(),
  /** The version of its role's approach it started with, and keeps. Absent means the built-in one (0). */
  promptVersion: z.number().int().nonnegative().optional(),
  /** For an agent started for a task: how many model calls a turn may make. None for any other agent. */
  maxCalls: z.number().int().positive().optional(),
});
export type Agent = z.infer<typeof Agent>;
