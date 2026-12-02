import type { Agent, AgentId, PermissionRequest, RoleId, Task, TaskId, Workspace, WorkspaceId, WorkspaceMetrics } from '@drums/protocol';
import { ConflictError, NotFoundError } from '../errors.js';
import type { WorkspaceStore } from '../ports/store.js';
import type { RoleRegistry } from '../roles/registry.js';
import type { AgentRunner } from './agent-runner.js';
import { checkBudget, minutesSince, retryDepth } from './guards.js';

/** Absent means 2: plans need your OK, single delegations don't. */
export const DEFAULT_AUTONOMY = 2;

export interface GuardDeps {
  workspaces: Pick<WorkspaceStore, 'getWorkspace' | 'updateWorkspace'>;
  runner: Pick<AgentRunner, 'askUser'>;
  roles: RoleRegistry;
  /** From tracking, so nothing is computed twice. */
  metrics(workspace: WorkspaceId): Promise<WorkspaceMetrics>;
  /** How often a failed task may be retried in a row. */
  maxRetries: number;
}

export type Guards = ReturnType<typeof createGuards>;

/**
 * What keeps a hands-off workspace safe: the budget, the retry limit, and the approvals the autonomy level asks for.
 * Pure checks live in `guards.ts`; this applies them to a workspace and tells the orchestrator's agent when one stops it.
 */
export function createGuards({ workspaces, runner, roles, metrics, maxRetries }: GuardDeps) {
  /** Budget stops the user was told about, by workspace and lift, so they hear it once. */
  const told = new Set<string>();

  const load = async (workspace: WorkspaceId) => {
    const found = await workspaces.getWorkspace(workspace);
    if (!found) throw new NotFoundError(`No workspace ${workspace}.`);
    return found;
  };

  const orchestratorOf = (found: Workspace): Agent | undefined =>
    found.agents.find((agent) => !agent.closed && roles.has(agent.role) && roles.get(agent.role).orchestrates);

  /** Why the budget stops it now, if it does. */
  const overBudget = async (found: Workspace, tasks: readonly Task[]) => {
    if (!found.budget) return undefined;
    const spent = await metrics(found.id);
    return checkBudget({ costUsd: spent.usage.costUsd, tasks: spent.tasks.total, minutes: minutesSince(tasks, new Date(spent.at)) }, found.budget, found.budgetLifts ?? 0);
  };

  /** Once per stop: the orchestrator shows as needing you, with why. */
  const tell = async (found: Workspace, reason: string) => {
    const mark = `${found.id}/${found.budgetLifts ?? 0}`;
    const orchestrator = orchestratorOf(found);
    if (told.has(mark) || !orchestrator) return;
    told.add(mark);
    const message = `The budget is reached: ${reason}. No new tasks start; running ones finish their turn. Send a message to let it go on for another quarter of the budget, or change the budget in the workspace details.`;
    await runner.askUser(found.id, orchestrator.id, 'Budget reached', message);
  };

  const approvedPlan = (found: Workspace, agent: AgentId): PermissionRequest | undefined =>
    found.permissions.filter((row) => row.agent === agent && row.gate?.kind === 'plan' && row.status === 'allowed').at(-1);

  return {
    /** The id of the latest plan the user approved for this agent. */
    approvedPlanOf: async (workspace: WorkspaceId, agent: AgentId) => approvedPlan(await load(workspace), agent)?.id,
    /**
     * Before an orchestrating agent delegates. Throws what refuses it. `gate` says the user must OK this one
     * delegation first; `plan` is the approved plan it falls under.
     */
    async beforeDelegate(workspace: WorkspaceId, by: AgentId, role: RoleId, tasks: readonly Task[]): Promise<{ gate: boolean; plan?: string }> {
      const found = await load(workspace);
      const caller = found.agents.find((agent) => agent.id === by);
      if (found.mode !== 'orchestrated' || !caller || !roles.get(caller.role).orchestrates) return { gate: false };
      const reason = await overBudget(found, tasks);
      if (reason) {
        await tell(found, reason);
        throw new ConflictError(`The budget is reached: ${reason}. End your turn: the user decides whether to go on.`);
      }
      const autonomy = found.autonomy ?? DEFAULT_AUTONOMY;
      const plan = approvedPlan(found, by);
      if (autonomy <= 2 && !plan) throw new ConflictError('The user approves plans in this workspace: call propose_plan, end your turn, and delegate once it is approved.');
      return { gate: autonomy === 1 && roles.get(role).handoverNeedsOk === true, ...(plan ? { plan: plan.id } : {}) };
    },
    /** Before a retry: a chain of retries stops at the limit, and the user is asked. */
    async beforeRetry(workspace: WorkspaceId, by: AgentId, tasks: readonly Task[], failed: TaskId) {
      const depth = retryDepth(tasks, failed);
      if (depth < maxRetries) return;
      const message = `Task ${failed} failed after ${depth} ${depth === 1 ? 'retry' : 'retries'}. drums stops retrying it until you say how to go on.`;
      await runner.askUser(workspace, by, 'Retries used up', message);
      throw new ConflictError(`${message} End your turn: the user decides.`);
    },
    /** After any turn in an orchestrated workspace: tell the user once when the budget is reached. */
    async afterTurn(workspace: WorkspaceId, tasks: readonly Task[]) {
      const found = await load(workspace);
      if (found.mode !== 'orchestrated') return;
      const reason = await overBudget(found, tasks);
      if (reason) await tell(found, reason);
    },
    /** The user sent a message: if the budget stopped the workspace, it may go on for another quarter. */
    async userSpoke(workspace: WorkspaceId, tasks: readonly Task[]) {
      const found = await load(workspace);
      if (found.mode !== 'orchestrated' || !(await overBudget(found, tasks))) return;
      await workspaces.updateWorkspace(workspace, (w) => ({ ...w, budgetLifts: (w.budgetLifts ?? 0) + 1 }));
    },
  };
}
