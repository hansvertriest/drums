import { DEFAULT_STRATEGY } from '@drums/protocol';
import { createPromptAnatomy, type PromptAnatomyService } from './anatomy/anatomy.js';
import { createAgentService, type AgentService } from './agents/agent-service.js';
import type { TurnCheckRegistry } from './agents/turn-checks/registry.js';
import { createArtifactService, type ArtifactService } from './artifacts/artifact-service.js';
import type { ArtifactKindRegistry } from './artifacts/registry.js';
import { createCodeService, type CodeService } from './code/code-service.js';
import { EMPTY_MODEL, unbuiltIds } from './code/model.js';
import { createCodeSessions } from './code/code-sessions.js';
import { createSessionKeeper } from './code/session-keeper.js';
import type { EventBus } from './events/event-bus.js';
import { createFeedbackService, type FeedbackService } from './feedback/feedback-service.js';
import type { AgentBackend } from './ports/agent-backend.js';
import type { Clock } from './ports/clock.js';
import type { Timers } from './ports/timers.js';
import type { CodeReview } from './ports/code-review.js';
import type { Dependencies } from './ports/dependencies.js';
import type { DesignFiles } from './ports/design-files.js';
import type { Git } from './ports/git.js';
import type { Folders } from './ports/folders.js';
import type { Ids } from './ports/ids.js';
import type { ClaudeCodeCli } from './ports/claude-code-cli.js';
import type { OneOffSessionStore } from './ports/one-off-session-store.js';
import type { TerminalHost } from './ports/terminal-host.js';
import { createOneOffSessions, type OneOffSessions } from './sessions/one-off-sessions.js';
import { createReviewShelf, type ReviewShelfService } from './review/review-shelf.js';
import type { Projects } from './ports/projects.js';
import type { RolePicker } from './ports/role-picker.js';
import type { RolePrompts } from './ports/role-prompts.js';
import type { CustomRoles } from './ports/custom-roles.js';
import type { Strategies } from './ports/strategies.js';
import { createBuiltInStrategyRegistry, createProposalService, createStrategyService, type ProposalService, type StrategyService } from './strategies/index.js';
import type { Store } from './ports/store.js';
import { createAgentRunner, createDecisions, createGuards, createOrchestrator, createTaskService, type Ceilings, type Orchestrator, type TaskService } from './orchestration/index.js';
import { createTrackingService, type TrackingService } from './tracking/index.js';
import { createPostService, type PostService } from './posts/post-service.js';
import type { RoleRegistry } from './roles/registry.js';
import { createCustomRoleService, type CustomRoleService } from './roles/custom-role-service.js';
import { createRolePromptService, type RolePromptService } from './roles/role-prompt-service.js';
import type { ToolRegistry } from './tools/registry.js';
import { createBlockSwitches, type BlockSwitchService } from './told/switches.js';
import { createToldLog, type ToldLog } from './told/told-log.js';
import { createWorkspaceService, type WorkspaceService } from './workspaces/workspace-service.js';

/** Enough to work in parallel, few enough to follow. */
export const DEFAULT_MAX_PARALLEL = 3;
/** Well short of the context window, so the briefing and the next turns still fit. */
export const DEFAULT_ROLLOVER_TOKENS = 150_000;
/** A first try and two more; then the user decides. */
export const DEFAULT_MAX_RETRIES = 2;
/** Enough for a commit-sized task at M; L for the rare big one. */
export const DEFAULT_CEILINGS: Ceilings = { S: 20, M: 40, L: 70 };

export interface ServiceDeps {
  store: Store;
  backend: AgentBackend;
  events: EventBus;
  clock: Clock;
  /** Work at a wall-clock moment, such as resuming after the usage limit resets. */
  timers: Timers;
  ids: Ids;
  roles: RoleRegistry;
  tools: ToolRegistry;
  artifactKinds: ArtifactKindRegistry;
  turnChecks: TurnCheckRegistry;
  rolePicker: RolePicker;
  /** Saved overrides of each role's approach. */
  rolePrompts: RolePrompts;
  /** Where roles made in Settings are written. */
  customRoles: CustomRoles;
  /** Saved strategies and versions of built-in ones. */
  strategies: Strategies;
  git: Git;
  dependencies: Dependencies;
  projects: Projects;
  codeReview: CodeReview;
  /** The design files drums keeps next to each worktree: when they were written, and removing them after the build. */
  designFiles: DesignFiles;
  /** Where the map's frame of a repo is served. */
  viewerUrl(workspace: string, repo: string): string;
  /** The role drums falls back on when the picker returns nothing usable. */
  firstRole: string;
  /** How many delegated tasks may run at once per workspace. 3 if not given. */
  maxParallel?: number;
  /** The context size, in tokens, past which the orchestrator's session starts fresh. 150k if not given. */
  rolloverTokens?: number;
  /** How often a failed task may be retried in a row before the user is asked. 2 if not given. */
  maxRetries?: number;
  /** The model calls a task's turn may make at each size. S 20, M 40, L 70 if not given. */
  ceilings?: Ceilings;
  /** Where one-off sessions are kept: apart from the workspaces. */
  sessionStore: OneOffSessionStore;
  /** Checks a one-off session's folder. */
  folders: Folders;
  /** Runs one-off sessions' terminals. */
  terminals: TerminalHost;
  /** What a one-off session's terminal runs: the Claude Code CLI. */
  claudeCli: ClaudeCodeCli;
  /** How long a workspace's code sessions outlast the last reason to keep them, so a reload doesn't churn them. */
  sessionGraceMs: number;
}

export interface Services {
  posts: PostService;
  artifacts: ArtifactService;
  agents: AgentService;
  feedback: FeedbackService;
  workspaces: WorkspaceService;
  code: CodeService;
  tasks: TaskService;
  /** Delegation: tasks handed to fresh sub-agents, and their results back to the delegating agent. */
  orchestrator: Orchestrator;
  /** The metrics read model. */
  tracking: TrackingService;
  /** Each role's approach: the built-in one or a saved override. */
  rolePrompts: RolePromptService;
  /** Roles made in Settings: created, edited and deleted while drums runs. */
  customRoles: CustomRoleService;
  /** What an agent of each role gets, in order: Settings → Role prompts shows it. */
  promptAnatomy: PromptAnatomyService;
  /** What drums sent each agent, turn by turn, in labelled parts. */
  told: ToldLog;
  /** The per-turn blocks a workspace leaves out. */
  blockSwitches: BlockSwitchService;
  strategies: StrategyService;
  /** Changes proposed from retrospectives, applied only from the user's sent answers. */
  proposals: ProposalService;
  /** Plain Claude Code sessions that belong to no workspace. */
  sessions: OneOffSessions;
  /** What waits for the user's eyes across all workspaces, and the seen marks it reads. */
  reviewShelf: ReviewShelfService;
  /** Ends what keeps running in the background. */
  close(): Promise<void>;
}

/** The services need each other in rings (artifacts → feedback → agents → artifacts, agents → code → agents), so one place ties them. */
export function createServices(deps: ServiceDeps): Services {
  const { store, backend, events, clock, ids, roles, tools, artifactKinds, turnChecks, rolePicker, firstRole } = deps;
  const { git, dependencies, projects, codeReview, viewerUrl, sessionGraceMs } = deps;
  const posts = createPostService({ store, events, clock });
  const tasks = createTaskService({ store, events, clock });
  const tracking = createTrackingService({ store, events, clock, autonomyOf: async (workspace) => (await guards.settings(workspace)).autonomy });
  const rolePrompts = createRolePromptService({ roles, prompts: deps.rolePrompts });
  const customRoles = createCustomRoleService({ roles, store: deps.customRoles, tools, artifactKinds, rolePrompts });
  const promptAnatomy = createPromptAnatomy({ roles, tools, turnChecks, rolePrompts });
  const strategies = createStrategyService({ builtIns: createBuiltInStrategyRegistry(), store: deps.strategies });
  const proposals = createProposalService({
    store,
    strategies,
    clock,
    roles: {
      current: (role) => rolePrompts.current(role),
      approach: async (role, version) => (await rolePrompts.version(role, version)).approach,
      save: async (role, approach, source) => void (await rolePrompts.save(role, approach, source)),
    },
  });
  const artifacts = createArtifactService({
    store,
    events,
    clock,
    kinds: artifactKinds,
    posts,
    onNewVersion: (workspace, artifact, previous, next) => feedback.carryOver(workspace, artifact, previous, next),
  });
  const told = createToldLog({ store, clock });
  const blockSwitches = createBlockSwitches({ store, checks: turnChecks });
  const agents = createAgentService({ store, backend, events, clock, ids, roles, tools, posts, artifacts, rolePicker, turnChecks, firstRole, rolePrompts, told, code: () => code, orchestration: () => orchestrator, proposals: () => proposals });
  const runner = createAgentRunner(agents, store);
  /** The strategy version a workspace is pinned to, as orchestration reads it. */
  const strategyOf = async (workspace: string) => {
    const pinned = (await store.getWorkspace(workspace))?.strategy;
    if (!pinned) return undefined;
    const version = await strategies.version(pinned.id, pinned.version).catch(() => undefined);
    return version && { id: pinned.id, version: version.version, name: version.name, playbook: version.playbook, settings: version.settings };
  };
  const guards = createGuards({ workspaces: store, runner, roles, metrics: tracking.metrics, maxRetries: deps.maxRetries ?? DEFAULT_MAX_RETRIES, strategyOf,
    maxParallel: deps.maxParallel ?? DEFAULT_MAX_PARALLEL,
    designWrittenAt: async (workspace) => {
      const times = (await code.designs(workspace)).map(({ writtenAt }) => writtenAt.getTime());
      return times.length > 0 ? new Date(Math.max(...times)) : undefined;
    },
  });
  const orchestrator = createOrchestrator({
    tasks,
    runner,
    guards,
    timers: deps.timers,
    clock,
    workspaceIds: async () => (await store.listWorkspaces()).map((workspace) => workspace.id),
    posts,
    roles,
    events,
    decisions: createDecisions({ store, events, posts, clock }),
    maxParallel: deps.maxParallel ?? DEFAULT_MAX_PARALLEL,
    ceilings: deps.ceilings ?? DEFAULT_CEILINGS,
    taskUsage: async (workspace) => (await tracking.metrics(workspace)).byTask,
    strategyOf,
    retrospective: (workspace) => tracking.retrospective(workspace),
    markFinished: async (workspace) => void (await store.updateWorkspace(workspace, (w) => ({ ...w, finishedAt: clock.now().toISOString() }))),
    rolloverTokens: deps.rolloverTokens ?? DEFAULT_ROLLOVER_TOKENS,
    designs: {
      async pending(workspace) {
        const kept = await code.designs(workspace);
        if (kept.length === 0) return [];
        const models = await code.models(workspace);
        return kept.map(({ repo, path }) => {
          const model = models.find((entry) => entry.repo === repo)?.model ?? EMPTY_MODEL;
          return { repo, path, ...unbuiltIds(model), ...(model.designError !== undefined ? { error: model.designError } : {}) };
        });
      },
      async questions(workspace) {
        const found = await store.getWorkspace(workspace);
        const writers = new Set((found?.agents ?? []).filter((agent) => roles.has(agent.role) && roles.get(agent.role).writesDesigns).map((agent) => agent.id));
        if (writers.size === 0) return undefined;
        const asked = (await artifacts.list(workspace)).filter((artifact) => !artifact.archived && writers.has(artifact.versions[0]?.by ?? ''));
        return asked.sort((a, b) => a.createdAt.localeCompare(b.createdAt)).at(-1)?.title;
      },
      remove: async (workspace) => void (await code.removeDesigns(workspace)),
    },
  });
  const sessions = createSessionKeeper(createCodeSessions({ codeReview, store, events, viewerUrl }), { store, events, clock, graceMs: sessionGraceMs });
  const code = createCodeService({ store, git, dependencies, projects, codeReview, sessions, designFiles: deps.designFiles });
  const feedback = createFeedbackService({ store, events, clock, artifacts, posts, agents: () => agents, code: () => code, roles });
  const workspaces = createWorkspaceService({
    strategies: {
      pin: async (id) => ({ id, version: (await strategies.current(id)).version }),
      fallback: DEFAULT_STRATEGY,
    },
    strategyChanged: (workspace) => orchestrator.strategyChanged(workspace),
    costOf: async (workspace) => (await store.listTurns(workspace)).reduce((sum, turn) => sum + (turn.usage?.costUsd ?? 0), 0),
    ...{ store, clock, ids, events, tasks, agents, artifacts, posts, feedback, code, roles, rolePicker, firstRole },
  });
  // Its own service: it shares only the bus, the clock and the ids with the workspace services (r1).
  const oneOffSessions = createOneOffSessions({ store: deps.sessionStore, events, clock, ids, folders: deps.folders, terminals: deps.terminals, cli: deps.claudeCli });
  const reviewShelf = createReviewShelf({ store, artifacts, posts, kinds: artifactKinds, events, clock });
  return {
    posts,
    artifacts,
    agents,
    feedback,
    workspaces,
    code,
    tasks,
    tracking,
    rolePrompts,
    customRoles,
    promptAnatomy,
    told,
    blockSwitches,
    strategies,
    proposals,
    orchestrator,
    sessions: oneOffSessions,
    reviewShelf,
    async close() {
      orchestrator.close();
      await oneOffSessions.closeAll();
      agents.closeAll();
      tracking.close();
      await sessions.close();
    },
  };
}
