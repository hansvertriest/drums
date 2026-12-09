import type { TurnCheck } from './turn-check.js';

/** At most this many problem lines per nudge: the agent runs the check itself for the rest. */
const MAX_LINES = 10;

/**
 * Q6: `dyffle model check` found errors (`conflict`, `several-ids`) in a repo's tags or against its design.
 * Warnings never nudge: an `unknown-id` or `planned-dependency` is fine while the missing piece lands later.
 * It nudges and no more: nothing is blocked, and drums changes no tags itself.
 */
export const modelCheckErrors: TurnCheck = {
  id: 'model-check-errors',
  nudge: 'The model check found errors in the @mechanic / @entity tags: each id needs one home, and a declaration carries one id. Fix them and commit:',
  async detect({ workspace, role }, { code }) {
    if (!role.needsRepo || workspace.repos.length === 0) return false;
    const errors = (await code.modelChecks(workspace.id)).flatMap(({ repo, check }) =>
      check.problems.filter(({ severity }) => severity === 'error').map(({ type, message }) => `- ${repo}: ${type}: ${message}`),
    );
    if (errors.length === 0) return false;
    const shown = errors.slice(0, MAX_LINES);
    return { lines: errors.length > shown.length ? [...shown, `- … and ${errors.length - shown.length} more`] : shown };
  },
};
