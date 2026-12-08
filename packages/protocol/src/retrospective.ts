import { z } from 'zod';
import { RoleId } from './ids.js';
import { TaskId } from './task.js';
import { Autonomy } from './workspace.js';

const Count = z.number().int().nonnegative();

/**
 * Everything a retrospective needs about a job, computed in core from what was recorded. Definitions:
 * - retries: tasks that retry a failed one. reviewRounds: review tasks. fixTasks: fix tasks created after a
 *   review task. partials: tasks that stopped at their size.
 * - plan: the steps of the approved plans against the tasks delegated under them, matched by plan, role and
 *   title (case-insensitive). added: delegated tasks no step matches (retries left out); dropped: steps no
 *   task matches; retried: tasks that were retried.
 * - neededYou: Needs input notes, gate rows (plans and delegations to approve), your messages, budget lifts,
 *   and the time at least one agent waited on you.
 * - vsIntent: the stops the autonomy level expects against the stops that happened (Needs input + gate rows).
 */
export const Retrospective = z.object({
  strategy: z.object({ id: z.string(), version: z.number().int().nonnegative() }).optional(),
  /** The role-prompt version each role last ran with. */
  promptVersions: z.record(RoleId, z.number().int().nonnegative()),
  iterations: z.object({ retries: Count, reviewRounds: Count, fixTasks: Count, partials: Count }),
  plan: z.object({ planned: Count, ran: Count, added: z.array(z.string()), dropped: z.array(z.string()), retried: z.array(z.string()) }),
  neededYou: z.object({ requestInputs: Count, gateRows: Count, yourMessages: Count, budgetLifts: Count, waitingMs: z.number().nonnegative() }),
  cost: z.object({
    total: z.number().nonnegative(),
    byRole: z.array(z.object({ role: RoleId, costUsd: z.number().nonnegative() })),
    topTasks: z.array(z.object({ task: TaskId, title: z.string(), costUsd: z.number().nonnegative(), calls: Count, avgContext: Count })),
  }),
  vsIntent: z.object({ autonomy: Autonomy, expectedStops: Count, actualStops: Count, note: z.string() }),
});
export type Retrospective = z.infer<typeof Retrospective>;
