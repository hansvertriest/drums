import { z } from 'zod';
import { Agent } from './agent.js';
import { BranchName, RepoName, RoleId, WorkspaceId } from './ids.js';
import { PermissionRequest } from './permission.js';

/** A repo attached to a workspace: a worktree of `source`, in the folder named `name`. */
export const WorkspaceRepo = z.object({
  name: RepoName,
  /** Where the repo itself is. Never shown. */
  source: z.string().min(1),
  /** The branch this one was started from. */
  base: BranchName,
  /** Marks of the review comments Send already delivered, so they go once. */
  delivered: z.array(z.string()).default([]),
});
export type WorkspaceRepo = z.infer<typeof WorkspaceRepo>;

/** How often each end-of-turn check had to nudge each role: role → check → count. */
export const NudgeCounts = z.record(RoleId, z.record(z.string(), z.number().int().nonnegative()));
export type NudgeCounts = z.infer<typeof NudgeCounts>;

/**
 * - `peer`: agents work side by side, guided by you, and hand work to each other.
 * - `orchestrated`: one orchestrator takes the goal and delegates tasks to fresh sub-agents.
 */
export const WorkspaceMode = z.enum(['peer', 'orchestrated']);
export type WorkspaceMode = z.infer<typeof WorkspaceMode>;

/** How much the orchestrator may do before you approve: 1 asks most, 3 least. Enforced from M11. */
export const Autonomy = z.union([z.literal(1), z.literal(2), z.literal(3)]);
export type Autonomy = z.infer<typeof Autonomy>;

/** Limits after which an orchestrated workspace stops delegating and asks you. Enforced from M11. */
export const Budget = z.object({
  costUsd: z.number().positive().optional(),
  minutes: z.number().int().positive().optional(),
  tasks: z.number().int().positive().optional(),
});
export type Budget = z.infer<typeof Budget>;

/**
 * @entity workspace
 * @holds One piece of work: its goal, agents, repos and branch, permissions, mode, strategy, autonomy and budget.
 * @dependsOn agent
 */
export const Workspace = z.object({
  id: WorkspaceId,
  /** Empty in a workspace opened by name until its first message, in an orchestrated one, or for good otherwise. */
  goal: z.string(),
  /** Its name: typed when it was opened, or made from the goal. Without one, the goal is shown. */
  title: z.string().min(1).optional(),
  createdAt: z.iso.datetime(),
  agents: z.array(Agent),
  repos: z.array(WorkspaceRepo).default([]),
  /** Shared by all its repos; absent without repos. */
  branch: BranchName.optional(),
  /** Every permission request, answered or not: the thread shows them as rows. */
  permissions: z.array(PermissionRequest).default([]),
  nudges: NudgeCounts.default({}),
  /** Handovers since the user last sent something: what stops agents passing work around without end. */
  handoversInARow: z.number().int().nonnegative().default(0),
  /** Archived by the user: out of the strip, its sessions stopped, until it is restored. */
  archivedAt: z.iso.datetime().optional(),
  /** Absent means `peer`, as for every workspace made before modes. */
  mode: WorkspaceMode.optional(),
  /** The strategy version an orchestrated workspace runs, pinned when it starts or switches. */
  strategy: z.object({ id: z.string().min(1), version: z.number().int().nonnegative() }).optional(),
  /** Autonomy 1: a task finished, and nothing is delegated until you have answered. */
  heldForYou: z.boolean().optional(),
  /** The orchestrator called the job finished: its retrospective follows. */
  finishedAt: z.iso.datetime().optional(),
  /** Absent means the strategy's level, else 2. */
  autonomy: Autonomy.optional(),
  budget: Budget.optional(),
  /** How often you let it go past its budget: each time adds a quarter of the budget. */
  budgetLifts: z.number().int().nonnegative().optional(),
  /** Dependency installs that failed when it was opened by name alone, kept for its first agent to hear of. */
  failedInstalls: z.array(z.object({ repo: z.string(), error: z.string() })).optional(),
  /** Per-turn blocks (overview sections, model rules, nudges) left out of this workspace's turns, by id. */
  blocksOff: z.array(z.string()).optional(),
});
export type Workspace = z.infer<typeof Workspace>;

/** The state that most needs you. */
export const WorkspaceStatus = z.enum(['input', 'review', 'running', 'idle']);
export type WorkspaceStatus = z.infer<typeof WorkspaceStatus>;

export const WorkspaceSummary = z.object({
  id: WorkspaceId,
  goal: z.string(),
  title: z.string().optional(),
  status: WorkspaceStatus,
  /** The role that posted last, for the strip. */
  lastRole: RoleId.optional(),
  /** Where the last post by an agent is in the feed, so the strip can tell there is news. */
  lastPost: z.number().int().positive().optional(),
  /** Line counts of the branch, on code. */
  additions: z.number().int().nonnegative().optional(),
  deletions: z.number().int().nonnegative().optional(),
  archived: z.boolean().optional(),
  /** An orchestrated job that was finished. */
  finished: z.boolean().optional(),
  /** How many things wait on the user: agents asking, or pending permission requests, whichever is more. Absent at 0. */
  needsYou: z.number().int().positive().optional(),
  /** What its turns cost so far, in dollars. An estimate, not a bill. */
  costUsd: z.number().nonnegative().optional(),
});
export type WorkspaceSummary = z.infer<typeof WorkspaceSummary>;
