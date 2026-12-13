import type { MapState, ProjectList, Workspace, WorkspaceId, WorkspaceRepo } from '@drums/protocol';
import { ConflictError, InvalidError, NotFoundError } from '../errors.js';
import type { BranchChanges, Git } from '../ports/git.js';
import type { CodeModel, ModelCheck } from '../ports/code-model.js';
import type { CodeReview, ImpactResult, MapSource, PendingReview } from '../ports/code-review.js';
import type { Dependencies } from '../ports/dependencies.js';
import type { DesignFiles } from '../ports/design-files.js';
import type { Projects } from '../ports/projects.js';
import type { WorkspaceStore } from '../ports/store.js';
import { DESIGNS_FOLDER, findRepo } from './code-sessions.js';
import { EMPTY_MODEL, isModelAware, ownersMarkdown } from './model.js';
import type { KeptSessions } from './session-keeper.js';

export interface PendingCode extends PendingReview {
  repo: string;
}

export interface CodeService {
  projects(): Promise<ProjectList>;
  /**
   * Worktrees for a new workspace, all or none, with their dependencies installed. An install that
   * fails doesn't fail this: it comes back to be reported. Sessions start with `openAll`, once the
   * workspace exists, so nothing can open one before the installs are done.
   *
   * A branch the user named must be new in every repo: one that exists is refused, never reused, since it may be
   * another workspace's. A branch drums made up (`derived`) moves on to the next free `<branch>-2`, `-3`, … instead.
   * Comes back with the branch it used.
   */
  attach(
    workspace: WorkspaceId,
    requested: ReadonlyArray<{ name: string; base: string }>,
    branch: { name: string; derived: boolean },
  ): Promise<{ repos: WorkspaceRepo[]; branch: string; failedInstalls: Array<{ repo: string; error: string }> }>;
  /** Starts the sessions now, so the map is ready when it is opened. Those that can't run try again on demand. */
  openAll(workspace: WorkspaceId): Promise<void>;
  /** With the mechanism that owns each symbol it names, in a model-aware repo. */
  impact(workspace: WorkspaceId, target?: string): Promise<{ found: boolean; text: string }>;
  /** Each repo's structural model; empty for a repo with no tags, or whose session can't run. */
  models(workspace: WorkspaceId): Promise<Array<{ repo: string; model: CodeModel }>>;
  /** The repos whose code tags at least one mechanic or entity (D2): the work there is model-aware. */
  modelAware(workspace: WorkspaceId): Promise<string[]>;
  /** Where the repo's design file goes: in the workspace folder, never in the worktree (spec §7). */
  design(workspace: WorkspaceId, repo: string): string;
  /** The repos that have a design file now, with when it was last written. Reads no model, so it is cheap. */
  designs(workspace: WorkspaceId): Promise<KeptDesign[]>;
  /** Removes every repo's design file (Q11): each session restarts without it, and the tags are the model from then on. */
  removeDesigns(workspace: WorkspaceId): Promise<KeptDesign[]>;
  /** `dyffle model check` per repo whose check found something; a repo whose session can't run is left out. */
  modelChecks(workspace: WorkspaceId): Promise<Array<{ repo: string; check: ModelCheck }>>;
  /** Whether any repo's worktree has uncommitted changes. Needs no running session. */
  uncommitted(workspace: WorkspaceId): Promise<boolean>;
  mapState(workspace: WorkspaceId): Promise<MapState>;
  /** What the frame of one repo reads and writes. */
  mapSource(workspace: WorkspaceId, repo: string): Promise<MapSource>;
  viewerHtml(): string;
  /** Someone has this workspace open, so its sessions stay. Call what it returns when they leave. */
  view(workspace: WorkspaceId): () => void;
  changes(workspace: Workspace): Promise<BranchChanges>;
  /** Comments Send hasn't delivered, per repo that has any. */
  pendingReviews(workspace: WorkspaceId): Promise<PendingCode[]>;
  markDelivered(workspace: WorkspaceId, repo: string, marks: readonly string[]): Promise<void>;
}

/** A design file drums keeps for a repo (spec §7). */
export interface KeptDesign {
  repo: string;
  path: string;
  writtenAt: Date;
}

export interface CodeServiceDeps {
  store: WorkspaceStore;
  git: Git;
  dependencies: Dependencies;
  projects: Projects;
  codeReview: CodeReview;
  sessions: KeptSessions;
  designFiles: DesignFiles;
}

const NONE: BranchChanges = { files: 0, additions: 0, deletions: 0 };
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function createCodeService(deps: CodeServiceDeps): CodeService {
  const { store, git, dependencies, projects, codeReview, sessions, designFiles } = deps;

  const load = async (id: WorkspaceId) => {
    const workspace = await store.getWorkspace(id);
    if (!workspace) throw new NotFoundError(`No workspace ${id}.`);
    return workspace;
  };

  const withRepos = async (id: WorkspaceId) => {
    const workspace = await load(id);
    if (workspace.repos.length === 0) throw new InvalidError('This workspace has no repos attached.');
    return workspace;
  };

  /** Quiet about a worktree that isn't there: this is for a count on screen. */
  const repoChanges = (id: WorkspaceId, repo: WorkspaceRepo) =>
    git.changes(sessions.worktree(id, repo.name), repo.base).catch(() => NONE);

  const undo = async (id: WorkspaceId, added: ReadonlyArray<{ source: string; name: string; branch?: string | undefined }>) => {
    for (const { source, name, branch } of added) {
      await git.removeWorktree({ repo: source, path: sessions.worktree(id, name), branch }).catch(() => undefined);
    }
  };

  const nothingFound = (results: ReadonlyArray<{ repo: string; result: ImpactResult }>, target: string) => {
    const reasons = results.map(({ repo, result }) => (result.status === 'not-found' ? `${repo}: ${result.message}` : repo));
    return `Nothing matches "${target}". ${reasons.join(' ')}\nTry a Class.method, Class or function name, or a file path relative to its repo. A symbol in a file dyffle doesn't index can't be found; read the file instead. With no target you get a summary of the branch.`;
  };

  const designs: CodeService['designs'] = async (id) => {
    const { repos } = await load(id);
    const kept = await Promise.all(
      repos.map(async ({ name }) => {
        const path = sessions.design(id, name);
        const writtenAt = await designFiles.writtenAt(path);
        return writtenAt ? [{ repo: name, path, writtenAt }] : [];
      }),
    );
    return kept.flat();
  };

  const models: CodeService['models'] = async (id) => {
    const { repos } = await load(id);
    return Promise.all(
      repos.map(async (repo) => ({
        repo: repo.name,
        model: await sessions
          .session(id, repo)
          .then((session) => session.model())
          .catch(() => EMPTY_MODEL),
      })),
    );
  };

  return {
    async projects() {
      const listed = await Promise.all(
        projects.list().map(async ({ name, path }) => {
          const { names, current } = await git.branches(path).catch(() => ({ names: [] as string[], current: undefined }));
          const base = names.find((branch) => branch === 'main') ?? names.find((branch) => branch === 'master') ?? current ?? names[0];
          return base ? [{ name, branches: names, base }] : [];
        }),
      );
      return listed.flat();
    },
    async attach(id, requested, { name: wantedBranch, derived }) {
      const known = projects.list();
      const names = new Set(requested.map((repo) => repo.name));
      if (names.size !== requested.length) throw new InvalidError('A repo can only be attached once.');
      if (names.has(DESIGNS_FOLDER)) throw new InvalidError(`A repo can't be named ${DESIGNS_FOLDER}: the workspace keeps its designs in that folder.`);
      const wanted = requested.map(({ name, base }) => {
        const project = known.find((candidate) => candidate.name === name);
        if (!project) throw new InvalidError(`There is no project called ${name}.`);
        return { name, base, source: project.path };
      });
      const taken = new Map<string, string>();
      for (const { name, source } of wanted) {
        const { names } = await git.branches(source).catch(() => ({ names: [] as string[] }));
        for (const existing of names) if (!taken.has(existing)) taken.set(existing, name);
      }
      const clash = taken.get(wantedBranch);
      if (clash && !derived) throw new ConflictError(`The branch ${wantedBranch} already exists in ${clash}. Name another, or leave the branch to drums.`);
      let branch = wantedBranch;
      for (let n = 2; taken.has(branch); n++) branch = `${wantedBranch}-${n}`;
      const added: Array<{ source: string; name: string; branch?: string | undefined }> = [];
      const failedInstalls: Array<{ repo: string; error: string }> = [];
      try {
        for (const { name, base, source } of wanted) {
          const path = sessions.worktree(id, name);
          const { createdBranch } = await git.addWorktree({ repo: source, path, branch, base });
          added.push({ source, name, branch: createdBranch ? branch : undefined });
        }
        await Promise.all(
          wanted.map(({ name }) =>
            dependencies.install(sessions.worktree(id, name)).catch((error: unknown) => void failedInstalls.push({ repo: name, error: message(error) })),
          ),
        );
      } catch (error) {
        // Dyffle has made nothing to clean up yet: sessions only start once every worktree exists.
        await undo(id, added);
        throw error instanceof ConflictError ? error : new ConflictError(message(error));
      }
      const repos = wanted.map(({ name, base, source }) => ({ name, base, source, delivered: [] }));
      return { repos, branch, failedInstalls };
    },
    async openAll(id) {
      const { repos } = await load(id);
      await Promise.all(repos.map((repo) => sessions.session(id, repo).catch(() => undefined)));
    },
    async uncommitted(id) {
      const { repos } = await load(id);
      return (await Promise.all(repos.map((repo) => git.hasUncommitted(sessions.worktree(id, repo.name))))).some(Boolean);
    },
    async impact(id, target) {
      const { repos } = await withRepos(id);
      const results = await Promise.all(
        repos.map(async (repo) => {
          const prefix = `${repo.name}/`;
          // A path may come with its repo's folder, as the agent sees it from the workspace folder.
          const local = target?.startsWith(prefix) ? target.slice(prefix.length) : target;
          try {
            const session = await sessions.session(id, repo);
            const result = await session.impact(local);
            if (result.status === 'not-found' || result.symbols.length === 0) return { repo: repo.name, result };
            const mechanisms = ownersMarkdown(await session.model().catch(() => EMPTY_MODEL), result.symbols);
            return { repo: repo.name, result: mechanisms ? { ...result, markdown: `${result.markdown}\n\n${mechanisms}` } : result };
          } catch (error) {
            return { repo: repo.name, result: { status: 'not-found', message: message(error) } satisfies ImpactResult as ImpactResult };
          }
        }),
      );
      const hits = results.flatMap(({ repo, result }) => (result.status === 'not-found' ? [] : [{ repo, markdown: result.markdown }]));
      if (hits.length === 0) {
        const text = target ? nothingFound(results, target) : results.map(({ repo, result }) => `${repo}: ${result.status === 'not-found' ? result.message : ''}`).join('\n');
        return { found: false, text };
      }
      if (repos.length === 1) return { found: true, text: hits[0]!.markdown };
      return { found: true, text: hits.map(({ repo, markdown }) => `# ${repo}\n\n${markdown}`).join('\n\n') };
    },
    models,
    design: (id, repo) => sessions.design(id, repo),
    designs,
    async removeDesigns(id) {
      const kept = await designs(id);
      await Promise.all(kept.map(({ path }) => designFiles.remove(path)));
      return kept;
    },
    async modelChecks(id) {
      const { repos } = await load(id);
      const checks = await Promise.all(
        repos.map(async (repo) => ({
          repo: repo.name,
          check: await sessions
            .session(id, repo)
            .then((session) => session.modelCheck())
            .catch(() => undefined),
        })),
      );
      return checks.flatMap(({ repo, check }) => (check && check.problems.length > 0 ? [{ repo, check }] : []));
    },
    async modelAware(id) {
      return (await models(id)).filter(({ model }) => isModelAware(model)).map(({ repo }) => repo);
    },
    async mapState(id) {
      const { repos, branch } = await load(id);
      const states = await Promise.all(
        repos.map(async (repo) => {
          const [changes, pending, session] = await Promise.all([
            repoChanges(id, repo),
            codeReview.pendingReview(sessions.worktree(id, repo.name), repo.delivered),
            sessions.session(id, repo).then(
              () => ({}),
              (error: unknown) => ({ error: message(error) }),
            ),
          ]);
          return { name: repo.name, base: repo.base, ...changes, pendingComments: pending.comments, ...session };
        }),
      );
      return { ...(branch ? { branch } : {}), repos: states };
    },
    async mapSource(id, name) {
      const { repos } = await load(id);
      return (await sessions.session(id, findRepo(repos, name))).map;
    },
    viewerHtml: () => codeReview.viewerHtml(),
    view: sessions.view,
    async changes(workspace) {
      const counts = await Promise.all(workspace.repos.map((repo) => repoChanges(workspace.id, repo)));
      return counts.reduce(
        (sum, one) => ({ files: sum.files + one.files, additions: sum.additions + one.additions, deletions: sum.deletions + one.deletions }),
        NONE,
      );
    },
    async pendingReviews(id) {
      const { repos } = await load(id);
      const reviews = await Promise.all(
        repos.map(async (repo) => ({ repo: repo.name, ...(await codeReview.pendingReview(sessions.worktree(id, repo.name), repo.delivered)) })),
      );
      return reviews.filter((review) => review.marks.length > 0);
    },
    async markDelivered(id, name, marks) {
      await store.updateWorkspace(id, (workspace) => ({
        ...workspace,
        repos: workspace.repos.map((repo) => (repo.name === name ? { ...repo, delivered: [...new Set([...repo.delivered, ...marks])] } : repo)),
      }));
    },
  };
}
