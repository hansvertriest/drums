/** @mechanic tracking */
import type { Autonomy, Post, Retrospective, Task, Workspace, WorkspaceMetrics } from '@drums/protocol';

/** How many tasks the cost section names. */
const TOP_TASKS = 3;

export interface RetrospectiveInput {
  workspace: Workspace;
  tasks: readonly Task[];
  posts: readonly Post[];
  metrics: WorkspaceMetrics;
  /** The autonomy level in force, as orchestration's effective settings have it. */
  autonomy: Autonomy;
}

const sameTitle = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The approved plans' steps against the tasks delegated under them. See `Retrospective` for the definitions. */
function planVsRun(workspace: Workspace, tasks: readonly Task[]): Retrospective['plan'] {
  const plans = workspace.permissions.filter((row) => row.gate?.kind === 'plan' && row.status === 'allowed');
  const steps = plans.flatMap((row) => (row.gate?.kind === 'plan' ? (row.gate.steps ?? []) : []).map((step) => ({ ...step, plan: row.id })));
  const firsts = tasks.filter((task) => !task.retryOf);
  const matches = (step: (typeof steps)[number], task: Task) => task.plan === step.plan && task.role === step.role && sameTitle(task.title, step.title);
  const ran = steps.filter((step) => firsts.some((task) => matches(step, task)));
  return {
    planned: steps.length,
    ran: ran.length,
    added: firsts.filter((task) => !steps.some((step) => matches(step, task))).map((task) => task.title),
    dropped: steps.filter((step) => !ran.includes(step)).map((step) => step.title),
    retried: tasks.filter((task) => tasks.some((other) => other.retryOf === task.id)).map((task) => task.title),
  };
}

/** The stops the level means to make: plans to approve, Coder tasks to approve at 1, and a stop after each result at 1. */
function expectedStops(autonomy: Autonomy, workspace: Workspace, tasks: readonly Task[]): number {
  if (autonomy === 3) return 0;
  const plans = workspace.permissions.filter((row) => row.gate?.kind === 'plan').length;
  if (autonomy === 2) return plans;
  const delegations = workspace.permissions.filter((row) => row.gate?.kind === 'delegate').length;
  const results = tasks.filter((task) => task.status === 'done' || task.status === 'failed').length;
  return plans + delegations + results;
}

const noteOn = (expected: number, actual: number) =>
  actual === expected ? 'Stopped as often as the level expects.' : actual > expected ? `Stopped ${actual - expected} more times than the level expects.` : `Stopped ${expected - actual} fewer times than the level expects.`;

/** Everything a retrospective needs, from what was recorded. Pure, like `computeMetrics`, and in step with it. */
export function computeRetrospective({ workspace, tasks, posts, metrics, autonomy }: RetrospectiveInput): Retrospective {
  const firstReview = tasks.find((task) => task.kind === 'review');
  const needsInput = posts.filter((post) => post.kind === 'note' && post.title === 'Needs input').length;
  const gateRows = workspace.permissions.filter((row) => row.gate !== undefined).length;
  const expected = expectedStops(autonomy, workspace, tasks);
  const actual = needsInput + gateRows;
  const promptVersions: Record<string, number> = {};
  for (const agent of workspace.agents) if (agent.promptVersion !== undefined) promptVersions[agent.role] = agent.promptVersion;
  const titleOf = (id: string) => tasks.find((task) => task.id === id)?.title ?? id;
  return {
    ...(workspace.strategy ? { strategy: workspace.strategy } : {}),
    promptVersions,
    iterations: {
      retries: tasks.filter((task) => task.retryOf !== undefined).length,
      reviewRounds: tasks.filter((task) => task.kind === 'review').length,
      fixTasks: firstReview ? tasks.filter((task) => task.kind === 'fix' && task.createdAt >= firstReview.createdAt).length : 0,
      partials: tasks.filter((task) => task.partial).length,
    },
    plan: planVsRun(workspace, tasks),
    neededYou: {
      requestInputs: needsInput,
      gateRows,
      yourMessages: posts.filter((post) => post.kind === 'message').length,
      budgetLifts: workspace.budgetLifts ?? 0,
      waitingMs: metrics.waitingOnYouMs,
    },
    cost: {
      total: metrics.usage.costUsd,
      byRole: metrics.byRole.map(({ role, usage }) => ({ role, costUsd: usage.costUsd })),
      topTasks: [...metrics.byTask]
        .sort((a, b) => b.costUsd - a.costUsd)
        .slice(0, TOP_TASKS)
        .map(({ task, costUsd, calls, avgContext }) => ({ task, title: titleOf(task), costUsd, calls, avgContext })),
    },
    vsIntent: { autonomy, expectedStops: expected, actualStops: actual, note: noteOn(expected, actual) },
  };
}
