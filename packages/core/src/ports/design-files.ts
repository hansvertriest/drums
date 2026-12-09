/** The design files drums keeps next to each worktree (spec §7): the orchestration reads when they were written, and removes them. */
export interface DesignFiles {
  /** When the file at `path` was last written; undefined while there is none. */
  writtenAt(path: string): Promise<Date | undefined>;
  /** Removes the file at `path`; nothing happens if there is none. */
  remove(path: string): Promise<void>;
}
