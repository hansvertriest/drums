/**
 * The messages between drums and a dyffle host process. Types only, so the host can import them and still
 * run as plain TypeScript, with nothing to resolve but dyffle and Node.
 */

export interface StartOptions {
  root: string;
  baseRef: string;
  baseCacheDir: string;
  viewerUrl: string;
  /** The design file drums keeps for this worktree; it may not exist. */
  design: string;
}

/** What drums asks of the session; each method mirrors `LiveSession`'s. */
export type HostCall =
  | { method: 'start'; args: [StartOptions] }
  | { method: 'tick'; args: [] }
  | { method: 'labels'; args: [] }
  | { method: 'index'; args: [number] }
  /**
   * The live index's `model`, `design` and `designLink` as JSON, so the whole index needn't cross over, with
   * `designError` when the design file is not what the session runs: it doesn't read, or dyffle can't start with it.
   */
  | { method: 'model'; args: [] }
  | { method: 'views'; args: [] }
  | { method: 'source'; args: [string, string] }
  | { method: 'review'; args: [string] }
  | { method: 'saveReview'; args: [string, string, string | undefined] }
  | { method: 'stop'; args: [] };

export type HostRequest = HostCall & { id: number };

/** `invalid`: the request was refused as bad input, as opposed to something going wrong. */
export interface HostError {
  message: string;
  invalid: boolean;
}

export type HostMessage =
  | { type: 'result'; id: number; ok: true; value: unknown }
  | { type: 'result'; id: number; ok: false; error: HostError }
  /** Everything the session tells its subscribers, as dyffle sends it. */
  | { type: 'event'; event: string; data: unknown };
