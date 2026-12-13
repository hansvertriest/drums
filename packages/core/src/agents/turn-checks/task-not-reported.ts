/** @mechanic turn-checks */
import type { TurnCheck } from './turn-check.js';

/**
 * An agent started for a task ended its turn without `report_back`. If it still doesn't after the nudge,
 * the orchestrator finishes the task with the agent's last words and says there was no report.
 * A reopened agent's task is over: it owes nothing, and closes again instead (spec §4.1).
 */
export const taskNotReported: TurnCheck = {
  id: 'task-not-reported',
  nudge: 'You work on a delegated task and did not call report_back. Call it now with what you did and what came out of it: that summary is all the agent that delegated it gets.',
  detect: async ({ workspace, agent }, services) => agent.task !== undefined && !agent.reopened && services.tasks.owesReport(workspace.id, agent.id),
};
