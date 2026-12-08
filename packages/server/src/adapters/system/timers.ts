import type { Timers } from '@drums/core';

/** setTimeout can't wait longer than this; a later moment is reached in steps. */
const MAX_DELAY_MS = 2 ** 31 - 1;

/** `Timers` on the process clock. A restart loses them; the orchestrator rebuilds what it needs. */
export function createSystemTimers(): Timers {
  return {
    at(when, fn) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const arm = () => {
        const wait = when.getTime() - Date.now();
        timer = setTimeout(wait > MAX_DELAY_MS ? arm : fn, Math.max(0, Math.min(wait, MAX_DELAY_MS)));
        timer.unref();
      };
      arm();
      return () => clearTimeout(timer);
    },
  };
}
