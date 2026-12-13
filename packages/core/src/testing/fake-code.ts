import type { CodeModel, ModelCheck } from '../ports/code-model.js';
import type { CodeReview, CodeReviewEventType, CodeReviewSession, ImpactResult, OpenSessionRequest, PendingReview } from '../ports/code-review.js';
import type { Dependencies } from '../ports/dependencies.js';
import type { DesignFiles } from '../ports/design-files.js';
import type { BranchChanges, Git, WorktreeRequest } from '../ports/git.js';
import type { Project, Projects } from '../ports/projects.js';

export interface FakeReviewSession extends CodeReviewSession {
  request: OpenSessionRequest;
  stopped: boolean;
  emit(event: CodeReviewEventType): void;
}

/** Git, `gh`, dyffle and the project list, all in memory. A test sets what they answer. */
export function createFakeCode() {
  const state = {
    projectList: [{ name: 'api', path: '/repos/api' }, { name: 'web', path: '/repos/web' }] as Project[],
    worktrees: [] as WorktreeRequest[],
    removed: [] as string[],
    installs: [] as string[],
    sessions: [] as FakeReviewSession[],
    /** Per worktree. */
    changes: new Map<string, BranchChanges>(),
    /** Worktrees with uncommitted changes: add one to act as an edit, delete it to act as a commit. */
    uncommitted: new Set<string>(),
    impact: { status: 'found', markdown: '## impact', symbols: [] } as ImpactResult,
    /** Per worktree; a worktree without one has nothing tagged. */
    models: new Map<string, CodeModel>(),
    /** Per worktree; a worktree without one has no problems. */
    checks: new Map<string, ModelCheck>(),
    pending: new Map<string, PendingReview>(),
    /** Design files by path, with when they were written: set one to act as the Architect writing it. */
    designs: new Map<string, Date>(),
    failAdd: undefined as string | undefined,
    failOpen: undefined as string | undefined,
    failInstall: undefined as string | undefined,
  };

  const git: Git = {
    async addWorktree(request) {
      if (state.failAdd && request.repo.endsWith(state.failAdd)) throw new Error(`fatal: cannot add ${state.failAdd}`);
      state.worktrees.push(request);
      return { createdBranch: true };
    },
    removeWorktree: async ({ path }) => void state.removed.push(path),
    branches: async (repo) => ({ names: ['dev', 'main', ...state.worktrees.filter((w) => w.repo === repo).map((w) => w.branch)], current: repo.endsWith('web') ? 'dev' : 'main' }),
    changes: async (worktree) => state.changes.get(worktree) ?? { files: 1, additions: 2, deletions: 1 },
    hasUncommitted: async (worktree) => state.uncommitted.has(worktree),
  };

  const dependencies: Dependencies = {
    async install(worktree) {
      if (state.failInstall && worktree.endsWith(state.failInstall)) throw new Error('npm is not installed');
      state.installs.push(worktree);
    },
  };

  const projects: Projects = { list: () => state.projectList };

  const designFiles: DesignFiles = {
    writtenAt: async (path) => state.designs.get(path),
    remove: async (path) => void state.designs.delete(path),
  };

  const codeReview: CodeReview = {
    async open(request) {
      if (state.failOpen && request.worktree.endsWith(state.failOpen)) throw new Error('missing object');
      const listeners = new Set<(event: CodeReviewEventType) => void>();
      const session: FakeReviewSession = {
        request,
        stopped: false,
        map: {
          labels: async () => ['Branch (live)'],
          index: async () => '{}',
          views: async () => '{"views":[]}',
          source: async () => undefined,
          review: async () => '{}',
          saveReview: async () => {},
          subscribe: () => () => {},
        },
        subscribe(listener) {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        impact: async () => state.impact,
        model: async () => state.models.get(request.worktree) ?? { mechanisms: [], entities: [], warnings: [] },
        modelCheck: async () => state.checks.get(request.worktree) ?? { errors: 0, warnings: 0, problems: [] },
        async stop() {
          session.stopped = true;
        },
        emit(event) {
          for (const listener of listeners) listener(event);
        },
      };
      state.sessions.push(session);
      return session;
    },
    viewerHtml: () => '<!doctype html><title>viewer</title>',
    async pendingReview(worktree, delivered) {
      const pending = state.pending.get(worktree);
      const marks = pending?.marks.filter((mark) => !delivered.includes(mark)) ?? [];
      return marks.length > 0 ? { markdown: pending!.markdown, comments: marks.length, marks } : { markdown: '', comments: 0, marks: [] };
    },
  };

  return { ...state, state, git, dependencies, projects, codeReview, designFiles };
}
