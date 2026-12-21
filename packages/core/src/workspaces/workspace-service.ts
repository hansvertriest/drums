import type { Agent, CreateWorkspaceRequest, RoleId, UpdateWorkspaceRequest, Workspace, WorkspaceId, WorkspaceState, WorkspaceSummary } from '@drums/protocol';
import type { AgentService } from '../agents/agent-service.js';
import type { ArtifactService } from '../artifacts/artifact-service.js';
import { branchMapArtifactKind } from '../artifacts/branch-map.js';
import type { CodeService } from '../code/code-service.js';
import type { EventBus } from '../events/event-bus.js';
import { refuseIfArchived } from '../agents/agent-records.js';
import { InvalidError, NotFoundError } from '../errors.js';
import type { FeedbackService } from '../feedback/feedback-service.js';
import type { Clock } from '../ports/clock.js';
import type { Ids } from '../ports/ids.js';
import type { RolePick, RolePicker } from '../ports/role-picker.js';
import type { PostStore, WorkspaceStore } from '../ports/store.js';
import { isAuthored } from '../posts/feed.js';
import type { PostService } from '../posts/post-service.js';
import { pickRoles } from '../roles/pick-role.js';
import type { RoleRegistry } from '../roles/registry.js';
import { workspaceSlug } from './slug.js';
import { workspaceStatus } from './status.js';
import type { TaskService } from '../orchestration/index.js';

export interface WorkspaceService {
  /**
   * Creates the workspace, with its worktrees if repos are attached. Opened by name alone, it starts no agent and makes no
   * model call: an orchestrated one waits for its first message (`begin`), another for Add agent. With a goal it starts
   * the orchestrator on it, or the agents the request names, or else those drums picks for the goal.
   */
  create(request: Partial<CreateWorkspaceRequest>): Promise<WorkspaceState>;
  /** An orchestrated workspace opened without a goal: the first message becomes its goal and starts the orchestrator on it. */
  begin(id: WorkspaceId, goal: string): Promise<Agent>;
  list(): Promise<WorkspaceSummary[]>;
  state(id: WorkspaceId): Promise<WorkspaceState>;
  /** How freely an orchestrated workspace may go on: its autonomy level and budget. */
  update(id: WorkspaceId, change: UpdateWorkspaceRequest): Promise<Workspace>;
  /** Stops its agents and takes it out of the strip. Worktrees, branches and everything posted stay. */
  archive(id: WorkspaceId): Promise<void>;
  restore(id: WorkspaceId): Promise<void>;
}

export interface WorkspaceServiceDeps {
  store: WorkspaceStore & Pick<PostStore, 'listSteps'>;
  clock: Clock;
  ids: Ids;
  /** Announces a workspace created, archived or restored, so lists on every device follow. */
  events: Pick<EventBus, 'emit'>;
  tasks: Pick<TaskService, 'list'>;
  agents: AgentService;
  artifacts: ArtifactService;
  posts: PostService;
  feedback: FeedbackService;
  code: CodeService;
  roles: RoleRegistry;
  rolePicker: RolePicker;
  /** What a workspace starts with when the picker returns nothing usable (spec §4.4). */
  firstRole: RoleId;
  /** Strategies for orchestrated workspaces: pinning one's current version, and the one a new workspace runs. */
  strategies: {
    /** The current version of this strategy. Throws if there is no such strategy. */
    pin(id: string): Promise<{ id: string; version: number }>;
    /** What a new orchestrated workspace runs when the request names no strategy. */
    fallback: string;
  };
  /** The workspace switched strategy. Supplied lazily: the orchestrator is built after this service. */
  strategyChanged(workspace: WorkspaceId): Promise<void>;
  /** What a workspace's turns cost so far, in dollars, for its summary. Left out of the summary without it. */
  costOf?(workspace: WorkspaceId): Promise<number>;
}

/** Roles named by the caller rather than the picker: refused outright, because there is no model answer to fall back from. */
function refuseUnstartable(roles: RoleRegistry, picks: readonly RolePick[], hasRepos: boolean): void {
  for (const { role } of picks) {
    if (!roles.has(role)) throw new InvalidError(`Unknown role: ${role}.`);
    if (roles.get(role).orchestrates) throw new InvalidError(`The ${roles.get(role).name} starts only in an orchestrated workspace.`);
    if (roles.get(role).needsRepo && !hasRepos) throw new InvalidError(`The role ${role} needs a repo, and none is attached.`);
  }
}

export function createWorkspaceService(deps: WorkspaceServiceDeps): WorkspaceService {
  const { store, clock, ids, events, tasks, agents, artifacts, posts, feedback, code, roles, rolePicker, firstRole } = deps;

  const pick = (goal: string, hasRepos: boolean) => pickRoles({ picker: rolePicker, roles, fallback: firstRole }, { goal, hasRepos });
  /** Workspaces whose orchestrator is being started from the first message, so a second message can't start another. */
  const beginning = new Set<WorkspaceId>();

  const startAll = async (id: WorkspaceId, picks: readonly RolePick[]) => {
    const started = [];
    for (const { role, instruction } of picks) started.push(await agents.start(id, role, instruction));
    return started;
  };

  const reportInstalls = async (id: WorkspaceId, agent: Agent['id'], failed: ReadonlyArray<{ repo: string; error: string }>) => {
    for (const { repo, error } of failed) await agents.reportError(id, agent, `Could not install the dependencies of ${repo}: ${error}`);
  };
  /** Tells the workspace's first agent of the installs that failed before it had one, once. */
  const reportPendingInstalls = async (id: WorkspaceId, agent: Agent['id']) => {
    const found = await store.getWorkspace(id);
    if (!found?.failedInstalls) return;
    await store.updateWorkspace(id, (w) => {
      const next = { ...w };
      delete next.failedInstalls;
      return next;
    });
    await reportInstalls(id, agent, found.failedInstalls);
  };

  const state: WorkspaceService['state'] = async (id) => {
    const workspace = await store.getWorkspace(id);
    if (!workspace) throw new NotFoundError(`No workspace ${id}.`);
    const [threadPosts, steps, artifactViews, answers, taskList] = await Promise.all([
      posts.list(id),
      store.listSteps(id),
      artifacts.list(id),
      feedback.latestAnswers(id),
      tasks.list(id),
    ]);
    return { workspace, posts: threadPosts, steps, artifacts: artifactViews, answers, tasks: taskList, held: agents.held(id) };
  };

  const created = (id: WorkspaceId) => events.emit({ type: 'workspace.changed', workspace: id, change: 'created' });

  return {
    async create({ goal = '', repos: requested = [], branch, title, agents: requestedAgents, mode, strategy }) {
      if (!goal && !title) throw new InvalidError('Give the workspace a name.');
      const hasRepos = requested.length > 0;
      if (requestedAgents) refuseUnstartable(roles, requestedAgents, hasRepos);
      const orchestrator = roles.list().find((role) => role.orchestrates);
      if (mode === 'orchestrated' && requestedAgents) throw new InvalidError('An orchestrated workspace starts its orchestrator only: leave out the agents.');
      if (mode === 'orchestrated' && !orchestrator) throw new InvalidError('There is no orchestrator role.');
      const modeField = mode === 'orchestrated' ? { mode } : {};
      const id = workspaceSlug(title ?? goal, ids.next());
      const createdAt = clock.now().toISOString();
      const decide = async () => {
        if (mode === 'orchestrated') {
          // The orchestrator takes the goal; without one it starts on the first message (`begin`). No model call here.
          const pinned = await deps.strategies.pin(strategy ?? deps.strategies.fallback);
          return { picks: goal ? [{ role: orchestrator!.id, instruction: goal }] : [], titled: { ...(title ? { title } : {}), strategy: pinned } };
        }
        // Named agents, or the picker's for a goal. A workspace opened by name alone starts empty: Add agent fills it.
        const picked = requestedAgents ? { picks: requestedAgents } : goal ? await pick(goal, hasRepos) : { picks: [] };
        const named = title ?? picked.title;
        return { picks: picked.picks, titled: named ? { title: named } : {} };
      };
      if (!hasRepos) {
        const { picks, titled } = await decide();
        await store.createWorkspace({ id, goal, ...titled, ...modeField, createdAt, agents: [], repos: [], permissions: [], nudges: {}, handoversInARow: 0 });
        created(id);
        await startAll(id, picks);
        return state(id);
      }
      // A branch drums names after the workspace moves to a free `-2`, `-3`, …; one the user typed must be new.
      const derived = workspaceSlug(title ?? goal, '');
      const requestedBranch = branch ? { name: branch, derived: false } : { name: `drums/${derived || id}`, derived: true };
      const { repos, branch: name, failedInstalls } = await code.attach(id, requested, requestedBranch);
      const { picks, titled } = await decide();
      // With no agent to start yet, failed installs wait on the workspace for the first one.
      const pending = picks.length === 0 && failedInstalls.length > 0 ? { failedInstalls } : {};
      await store.createWorkspace({ id, goal, ...titled, ...modeField, ...pending, createdAt, agents: [], repos, branch: name, permissions: [], nudges: {}, handoversInARow: 0 });
      created(id);
      await artifacts.createEmpty(id, { title: branchMapArtifactKind.name, kind: branchMapArtifactKind.id });
      await code.openAll(id);
      const [first] = await startAll(id, picks);
      if (first) await reportInstalls(id, first.id, failedInstalls);
      return state(id);
    },
    async begin(id, goal) {
      const found = await store.getWorkspace(id);
      if (!found) throw new NotFoundError(`No workspace ${id}.`);
      refuseIfArchived(found);
      if (found.mode !== 'orchestrated') throw new InvalidError('Only an orchestrated workspace starts from its first message: add an agent.');
      const orchestrator = roles.list().find((role) => role.orchestrates);
      if (!orchestrator) throw new InvalidError('There is no orchestrator role.');
      if (found.goal || found.agents.length > 0 || beginning.has(id)) throw new InvalidError('This workspace has its goal already: message its orchestrator.');
      beginning.add(id);
      try {
        // The goal goes first, as the orchestrator's overview shows it; a start that fails takes it back, so the
        // workspace can begin again.
        await store.updateWorkspace(id, (w) => ({ ...w, goal }));
        let started: Agent;
        try {
          started = await agents.start(id, orchestrator.id, goal);
        } catch (error) {
          await store.updateWorkspace(id, (w) => ({ ...w, goal: '' }));
          throw error;
        }
        await reportPendingInstalls(id, started.id);
        return started;
      } finally {
        beginning.delete(id);
      }
    },
    async update(id, { autonomy, budget, strategy }) {
      const found = await store.getWorkspace(id);
      if (!found) throw new NotFoundError(`No workspace ${id}.`);
      if (strategy && found.mode !== 'orchestrated') throw new InvalidError('Only an orchestrated workspace runs a strategy.');
      // Switching pins the strategy's current version; the orchestrator hears of it, and running tasks go on.
      const pinned = strategy ? await deps.strategies.pin(strategy) : undefined;
      const updated = await store.updateWorkspace(id, (w) => {
        const next = { ...w, ...(autonomy ? { autonomy } : {}), ...(pinned ? { strategy: pinned } : {}) };
        if (budget === null) delete next.budget;
        else if (budget) next.budget = budget;
        return next;
      });
      if (pinned) await deps.strategyChanged(id);
      return updated;
    },
    async list() {
      const workspaces = await store.listWorkspaces();
      return Promise.all(
        workspaces.map(async (workspace) => {
          const { id, goal, title, agents: members, repos, archivedAt, finishedAt, permissions } = workspace;
          const last = (await posts.list(id)).filter(isAuthored).at(-1);
          const lastRole = members.find((agent) => agent.id === last?.agent)?.role;
          const counts = repos.length > 0 ? await code.changes(workspace) : undefined;
          const costUsd = await deps.costOf?.(id);
          // Agents waiting on an answer, and permission rows no agent's question already stands for.
          const asking = members.filter((agent) => agent.status === 'input').length;
          const needsYou = Math.max(asking, permissions.filter((request) => request.status === 'pending').length);
          return {
            id,
            goal,
            ...(title ? { title } : {}),
            status: workspaceStatus(members),
            ...(lastRole ? { lastRole } : {}),
            ...(last ? { lastPost: last.seq } : {}),
            ...(counts ? { additions: counts.additions, deletions: counts.deletions } : {}),
            ...(archivedAt ? { archived: true } : {}),
            ...(finishedAt ? { finished: true } : {}),
            ...(needsYou > 0 ? { needsYou } : {}),
            ...(costUsd !== undefined ? { costUsd } : {}),
          };
        }),
      );
    },
    state,
    async archive(id) {
      await state(id);
      await store.updateWorkspace(id, (w) => ({ ...w, archivedAt: clock.now().toISOString() }));
      await agents.pause(id);
      events.emit({ type: 'workspace.changed', workspace: id, change: 'archived' });
    },
    async restore(id) {
      await state(id);
      await store.updateWorkspace(id, (w) => ({ ...w, archivedAt: undefined }));
      events.emit({ type: 'workspace.changed', workspace: id, change: 'restored' });
    },
  };
}
