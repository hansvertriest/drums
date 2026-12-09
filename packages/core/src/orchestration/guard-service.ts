import type { Agent, AgentId, PermissionRequest, RoleId, Task, TaskId, Workspace, WorkspaceId, WorkspaceMetrics } from '@drums/protocol';
import { ConflictError, NotFoundError } from '../errors.js';
import type { WorkspaceStore } from '../ports/store.js';
import type { RoleRegistry } from '../roles/registry.js';
import type { AgentRunner } from './agent-runner.js';
import { effectiveSettings, FALLBACK, type EffectiveSettings, type PinnedStrategy } from './effective-settings.js';
import { checkBudget, minutesSince, retryDepth } from './guards.js';

/** Without a workspace setting or a strategy: plans need your OK, single delegations don't. */
export const DEFAULT_AUTONOMY = FALLBACK.autonomy;

/** What the orchestrator is told after a result at autonomy 1. */
export const STOP_AFTER_RESULT = 'Autonomy 1: summarise this result for the user and call request_input before you delegate again.';

export interface GuardDeps {
  workspaces: Pick<WorkspaceStore, 'getWorkspace' | 'updateWorkspace'>;
  runner: Pick<AgentRunner, 'askUser'>;
  roles: RoleRegistry;
  /** From tracking, so nothing is computed twice. */
  metrics(workspace: WorkspaceId): Promise<WorkspaceMetrics>;
  /** How often a failed task may be retried in a row. */
  maxRetries: number;
  /** The strategy version a workspace runs, if any. */
  strategyOf(workspace: WorkspaceId): Promise<PinnedStrategy | undefined>;
  /** Config: how many tasks run at once when the strategy doesn't say. */
  maxParallel: number;
  /** When a repo's design file was last written, the latest over the workspace's repos; undefined without one (Q3). */
  designWrittenAt(workspace: WorkspaceId): Promise<Date | undefined>;
}

/** Why a build waits while the approved plan still has the design to write (Q3). */
export const DESIGN_FIRST =
  'The plan the user approved writes a design first, and there is no design yet. Wait for the Architect\'s task to finish, then call propose_plan with the build tasks and the design they follow, end your turn, and delegate the build once it is approved.';

/** Why a build waits for the plan again after the design changed. */
export const DESIGN_AFTER_PLAN =
  'The design was written after the plan the user approved was proposed, so they have not approved this design yet. Call propose_plan again, end your turn, and delegate the build once it is approved.';

export type Guards = ReturnType<typeof createGuards>;

/**
 * What keeps a hands-off workspace safe: the budget, the retry limit, and the approvals the autonomy level asks for.
 * Pure checks live in `guards.ts`; this applies them to a workspace and tells the orchestrator's agent when one stops it.
 */
export function createGuards({ workspaces, runner, roles, metrics, maxRetries, strategyOf, maxParallel, designWrittenAt }: GuardDeps) {
  /** Budget stops the user was told about, by workspace and lift, so they hear it once. */
  const told = new Set<string>();

  const load = async (workspace: WorkspaceId) => {
    const found = await workspaces.getWorkspace(workspace);
    if (!found) throw new NotFoundError(`No workspace ${workspace}.`);
    return found;
  };

  const orchestratorOf = (found: Workspace): Agent | undefined =>
    found.agents.find((agent) => !agent.closed && roles.has(agent.role) && roles.get(agent.role).orchestrates);

  const settingsOf = async (found: Workspace): Promise<EffectiveSettings> => effectiveSettings(found, (await strategyOf(found.id))?.settings, { maxParallel });

  /** Why the budget stops it now, if it does. */
  const overBudget = async (found: Workspace, tasks: readonly Task[]) => {
    const { budget } = await settingsOf(found);
    if (!budget) return undefined;
    const spent = await metrics(found.id);
    return checkBudget({ costUsd: spent.usage.costUsd, tasks: spent.tasks.total, minutes: minutesSince(tasks, new Date(spent.at)) }, budget, found.budgetLifts ?? 0);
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

  /**
   * Q3: approving the plan approves the design. Why a build by `role` can't start under `by`'s approved plan now, if it can't:
   * a plan with an Architect task waits for the design, and a design needs a plan proposed after its last write.
   * Only in orchestrated workspaces at autonomy 1 and 2.
   */
  const designRefusal = async (found: Workspace, by: AgentId, role: RoleId): Promise<string | undefined> => {
    if (found.mode !== 'orchestrated' || !roles.has(role) || !roles.get(role).needsRepo) return undefined;
    if ((await settingsOf(found)).autonomy > 2) return undefined;
    const plan = approvedPlan(found, by);
    if (!plan) return undefined;
    const written = await designWrittenAt(found.id);
    if (!written) {
      const steps = plan.gate?.kind === 'plan' ? (plan.gate.steps ?? []) : [];
      return steps.some((step) => roles.has(step.role) && roles.get(step.role).writesDesigns) ? DESIGN_FIRST : undefined;
    }
    return Date.parse(plan.at) < written.getTime() ? DESIGN_AFTER_PLAN : undefined;
  };

  return {
    /** The orchestrating agent of a workspace, if it has one. */
    orchestratorOf: async (workspace: WorkspaceId) => orchestratorOf(await load(workspace)),
    /** What is in force for this workspace. */
    settings: async (workspace: WorkspaceId) => settingsOf(await load(workspace)),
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
      const { autonomy } = await settingsOf(found);
      if (autonomy === 1 && found.heldForYou) throw new ConflictError(`${STOP_AFTER_RESULT} End your turn now.`);
      const plan = approvedPlan(found, by);
      if (autonomy <= 2 && !plan) throw new ConflictError('The user approves plans in this workspace: call propose_plan, end your turn, and delegate once it is approved.');
      const refused = await designRefusal(found, by, role);
      if (refused) throw new ConflictError(refused);
      return { gate: autonomy === 1 && roles.get(role).handoverNeedsOk === true, ...(plan ? { plan: plan.id } : {}) };
    },
    /** Why a build by `role` delegated by `by` can't start now because of the design, if it can't (Q3). */
    designRefusal: async (workspace: WorkspaceId, by: AgentId, role: RoleId) => designRefusal(await load(workspace), by, role),
    /** Before a retry: a chain of retries stops at the limit, and the user is asked; a build waits for the design as a delegation does. */
    async beforeRetry(workspace: WorkspaceId, by: AgentId, tasks: readonly Task[], failed: TaskId, role: RoleId) {
      const refused = await designRefusal(await load(workspace), by, role);
      if (refused) throw new ConflictError(refused);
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
    /**
     * A task finished. At autonomy 1 the workspace holds until the user answers, and the orchestrator is told so:
     * true means the update should carry `STOP_AFTER_RESULT`.
     */
    async afterResult(workspace: WorkspaceId): Promise<boolean> {
      const found = await load(workspace);
      if (found.mode !== 'orchestrated' || (await settingsOf(found)).autonomy !== 1) return false;
      await workspaces.updateWorkspace(workspace, (w) => ({ ...w, heldForYou: true }));
      return true;
    },
    /** The user sent a message: the hold after a result lifts, and a stopped budget may go on for another quarter. */
    async userSpoke(workspace: WorkspaceId, tasks: readonly Task[]) {
      const found = await load(workspace);
      if (found.mode !== 'orchestrated') return;
      const lift = (await overBudget(found, tasks)) !== undefined;
      if (!lift && !found.heldForYou) return;
      await workspaces.updateWorkspace(workspace, (w) => {
        const next = { ...w, ...(lift ? { budgetLifts: (w.budgetLifts ?? 0) + 1 } : {}) };
        delete next.heldForYou;
        return next;
      });
    },
  };
}
