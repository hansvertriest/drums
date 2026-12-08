import type { Timers } from '../ports/timers.js';

/** `Timers` a test moves on by hand: nothing runs until `advanceTo` passes its moment. */
export function createFakeTimers(): Timers & { pending(): Date[]; advanceTo(moment: Date): void } {
  const scheduled = new Set<{ when: Date; fn: () => void }>();
  return {
    at(when, fn) {
      const entry = { when, fn };
      scheduled.add(entry);
      return () => void scheduled.delete(entry);
    },
    pending: () => [...scheduled].map((entry) => entry.when).sort((a, b) => a.getTime() - b.getTime()),
    advanceTo(moment) {
      const due = [...scheduled].filter((entry) => entry.when <= moment).sort((a, b) => a.when.getTime() - b.when.getTime());
      for (const entry of due) {
        scheduled.delete(entry);
        entry.fn();
      }
    },
  };
}
