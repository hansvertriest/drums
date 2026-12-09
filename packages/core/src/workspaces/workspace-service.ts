import type { CreateWorkspaceRequest, RoleId, UpdateWorkspaceRequest, Workspace, WorkspaceId, WorkspaceState, WorkspaceSummary } from '@drums/protocol';
import type { AgentService } from '../agents/agent-service.js';
import type { ArtifactService } from '../artifacts/artifact-service.js';
import { branchMapArtifactKind } from '../artifacts/branch-map.js';
import type { CodeService } from '../code/code-service.js';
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
  /** Creates the workspace, with its worktrees if repos are attached, and starts the agents the request names, or else those drums picks for the goal. */
  create(request: Pick<CreateWorkspaceRequest, 'goal'> & Partial<CreateWorkspaceRequest>): Promise<WorkspaceState>;
  list(): Promise<WorkspaceSummary[]>;
  state(id: WorkspaceId): Promise<WorkspaceState>;
  /** How freely an orchestrated workspace may go on: its autonomy level and budget. */
  update(id: WorkspaceId, change: UpdateWorkspaceRequest): Promise<Workspace>;
  /** The strategy the goal fits best, for the New workspace dialog. */
  suggestStrategy(goal: string): Promise<{ strategy: string }>;
  /** Stops its agents and takes it out of the strip. Worktrees, branches and everything posted stay. */
  archive(id: WorkspaceId): Promise<void>;
  restore(id: WorkspaceId): Promise<void>;
}

export interface WorkspaceServiceDeps {
  store: WorkspaceStore & Pick<PostStore, 'listSteps'>;
  clock: Clock;
  ids: Ids;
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
  /** Strategies for orchestrated workspaces: what can be offered, and pinning one's current version. */
  strategies: {
    offered(): Promise<Array<{ id: string; whenToUse: string }>>;
    /** The current version of this strategy. Throws if there is no such strategy. */
    pin(id: string): Promise<{ id: string; version: number }>;
    /** What a workspace runs when nothing fits better. */
    fallback: string;
  };
  /** The workspace switched strategy. Supplied lazily: the orchestrator is built after this service. */
  strategyChanged(workspace: WorkspaceId): Promise<void>;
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
  const { store, clock, ids, tasks, agents, artifacts, posts, feedback, code, roles, rolePicker, firstRole } = deps;

  const pick = (goal: string, hasRepos: boolean, strategies?: Array<{ id: string; whenToUse: string }>) =>
    pickRoles({ picker: rolePicker, roles, fallback: firstRole }, { goal, hasRepos, strategies });

  /** The strategy the goal fits best, from the same call that picks roles and names the work. */
  const suggest = async (goal: string, hasRepos: boolean) => {
    const answer = await pick(goal, hasRepos, await deps.strategies.offered());
    return { strategy: answer.strategy ?? deps.strategies.fallback, title: answer.title };
  };

  const startAll = async (id: WorkspaceId, picks: readonly RolePick[]) => {
    const started = [];
    for (const { role, instruction } of picks) started.push(await agents.start(id, role, instruction));
    return started;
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

  return {
    async create({ goal, repos: requested = [], branch, title: requestedTitle, agents: requestedAgents, mode, strategy: requestedStrategy }) {
      const hasRepos = requested.length > 0;
      if (requestedAgents) refuseUnstartable(roles, requestedAgents, hasRepos);
      const orchestrator = roles.list().find((role) => role.orchestrates);
      if (mode === 'orchestrated' && requestedAgents) throw new InvalidError('An orchestrated workspace starts its orchestrator only: leave out the agents.');
      if (mode === 'orchestrated' && !orchestrator) throw new InvalidError('There is no orchestrator role.');
      const modeField = mode === 'orchestrated' ? { mode } : {};
      const id = workspaceSlug(goal, ids.next());
      const createdAt = clock.now().toISOString();
      const decide = async () => {
        if (mode === 'orchestrated') {
          // The orchestrator takes the goal. The picker only names the work and suggests a strategy, unless one was chosen.
          const suggested = requestedStrategy ? { strategy: requestedStrategy, title: undefined } : await suggest(goal, hasRepos);
          const pinned = await deps.strategies.pin(suggested.strategy);
          const title = requestedTitle ?? suggested.title;
          return { picks: [{ role: orchestrator!.id, instruction: goal }], titled: { ...(title ? { title } : {}), strategy: pinned } };
        }
        const { picks, title: pickedTitle } = requestedAgents ? { picks: requestedAgents, title: undefined } : await pick(goal, hasRepos);
        const title = requestedTitle ?? pickedTitle;
        return { picks, titled: title ? { title } : {} };
      };
      if (!hasRepos) {
        const { picks, titled } = await decide();
        await store.createWorkspace({ id, goal, ...titled, ...modeField, createdAt, agents: [], repos: [], permissions: [], nudges: {}, handoversInARow: 0 });
        await startAll(id, picks);
        return state(id);
      }
      const name = branch ?? `drums/${id}`;
      const { repos, failedInstalls } = await code.attach(id, requested, name);
      const { picks, titled } = await decide();
      await store.createWorkspace({ id, goal, ...titled, ...modeField, createdAt, agents: [], repos, branch: name, permissions: [], nudges: {}, handoversInARow: 0 });
      await artifacts.createEmpty(id, { title: branchMapArtifactKind.name, kind: branchMapArtifactKind.id });
      await code.openAll(id);
      const [first] = await startAll(id, picks);
      if (first) {
        for (const { repo, error } of failedInstalls) {
          await agents.reportError(id, first.id, `Could not install the dependencies of ${repo}: ${error}`);
        }
      }
      return state(id);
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
    suggestStrategy: async (goal) => ({ strategy: (await suggest(goal, false)).strategy }),
    async list() {
      const workspaces = await store.listWorkspaces();
      return Promise.all(
        workspaces.map(async (workspace) => {
          const { id, goal, title, agents: members, repos, archivedAt, finishedAt } = workspace;
          const last = (await posts.list(id)).filter(isAuthored).at(-1);
          const lastRole = members.find((agent) => agent.id === last?.agent)?.role;
          const counts = repos.length > 0 ? await code.changes(workspace) : undefined;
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
          };
        }),
      );
    },
    state,
    async archive(id) {
      await state(id);
      await store.updateWorkspace(id, (w) => ({ ...w, archivedAt: clock.now().toISOString() }));
      await agents.pause(id);
    },
    async restore(id) {
      await state(id);
      await store.updateWorkspace(id, (w) => ({ ...w, archivedAt: undefined }));
    },
  };
}
