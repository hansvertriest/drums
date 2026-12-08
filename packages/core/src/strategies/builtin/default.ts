import type { BuiltInStrategy } from './built-in-strategy.js';

/**
 * How the orchestrator worked before strategies. Hidden since the real built-ins arrived: it stays readable for the
 * workspaces pinned to it, and is what a workspace falls back on when the picker suggests nothing.
 */
export const defaultStrategy: BuiltInStrategy = {
  id: 'default',
  name: 'Default',
  whenToUse: 'Any goal, when no other strategy fits.',
  playbook: 'Work as your approach describes: plan, get the plan approved, delegate commit-sized tasks, and have the result reviewed at the end.',
  settings: { autonomy: 2, reviews: 'end', taskSize: 'M' },
  hidden: true,
};
