import type { BuiltInStrategy } from './built-in-strategy.js';

/** How the orchestrator worked before strategies: what a workspace falls back on when nothing fits better. */
export const defaultStrategy: BuiltInStrategy = {
  id: 'default',
  name: 'Default',
  whenToUse: 'Any goal, when no other strategy fits.',
  playbook: 'Work as your approach describes: plan, get the plan approved, delegate commit-sized tasks, and have the result reviewed at the end.',
  settings: { autonomy: 2, reviews: 'end', taskSize: 'M' },
};
