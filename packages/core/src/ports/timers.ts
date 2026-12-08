/** Work at a moment in the wall-clock future, such as resuming after a usage limit resets. */
export interface Timers {
  /** Runs `fn` once at `when` (at once if that has passed). Returns how to cancel it. Never keeps the process alive. */
  at(when: Date, fn: () => void): () => void;
}
