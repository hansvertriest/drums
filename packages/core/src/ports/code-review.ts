import type { CodeModel, ModelCheck } from './code-model.js';

/** The subset of dyffle drums uses (spec §7). `core` never sees dyffle's own types. */
/** `views`: a dyffle of the branch, a commit or the uncommitted changes changed. */
export type CodeReviewEventType = 'views' | 'status' | 'review';

export type ImpactResult =
  /** Markdown for the agent: one node, one file, or the branch summary. `symbols`: the node ids it names. */
  | { status: 'found'; markdown: string; symbols: string[] }
  /** The name fits several nodes; the Markdown lists them. */
  | { status: 'ambiguous'; markdown: string; symbols: string[] }
  | { status: 'not-found'; message: string };

/** Comments Send hasn't delivered: the Markdown `dyffle comments` would print for them. */
export interface PendingReview {
  markdown: string;
  comments: number;
  /** Identify what is in `markdown`. Hand them back as `delivered` to leave it out next time. */
  marks: string[];
}

/**
 * What the map's frame reads and writes, as opaque JSON: the viewer's contract, not drums'. Asynchronous,
 * because the session may run in another process.
 */
export interface MapSource {
  labels(): Promise<string[]>;
  index(i: number): Promise<string | undefined>;
  /** The dyffles the viewer lists: the whole branch, one per commit, and the uncommitted changes. */
  views(): Promise<string>;
  source(key: string, path: string): Promise<string | undefined>;
  review(key: string): Promise<string | undefined>;
  /** Rejects with `InvalidError` if the review isn't one. */
  saveReview(key: string, json: string, client?: string): Promise<void>;
  subscribe(send: (event: string, data: unknown) => void): () => void;
}

export interface CodeReviewSession {
  readonly map: MapSource;
  subscribe(listener: (event: CodeReviewEventType) => void): () => void;
  /** A symbol or file's connections, or a summary of the branch with no target. Never throws on a bad target. */
  impact(target?: string): Promise<ImpactResult>;
  /** The structural model of the live branch, linked with the design if there is one. Empty when nothing is tagged. */
  model(): Promise<CodeModel>;
  /** `dyffle model check` on that model and the design: problems in the tags, and against the design. Nothing when nothing is tagged or planned. */
  modelCheck(): Promise<ModelCheck>;
  /** A stopped session stays stopped. `open` on the same worktree resumes it: commit dyffles and reviews are kept. */
  stop(): Promise<void>;
}

export interface OpenSessionRequest {
  worktree: string;
  /** The branch it is measured against. */
  baseRef: string;
  /** Where the viewer is, so `dyffle comments` works from an agent's shell. */
  viewerUrl: string;
  /**
   * The design drums keeps for this worktree, outside it, so it is never committed (spec §7). It may not
   * exist yet, and may appear, change or go while the session runs: the session follows it.
   */
  design: string;
}

export interface CodeReview {
  /** Starts a session, or resumes the stopped one of this worktree. Throws if it can't run. */
  open(request: OpenSessionRequest): Promise<CodeReviewSession>;
  /** The viewer page. */
  viewerHtml(): string;
  /** Reads what is stored in the worktree, so it needs no running session. */
  pendingReview(worktree: string, delivered: readonly string[]): Promise<PendingReview>;
}
