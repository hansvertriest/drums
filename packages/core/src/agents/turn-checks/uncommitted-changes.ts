/** @mechanic turn-checks */
import { inCore } from '../../anatomy/block.js';
import type { TurnCheck } from './turn-check.js';

/** Looks at the worktrees themselves, so it holds for changes made any way at all, the shell included. */
export const uncommittedChanges: TurnCheck = {
  id: 'uncommitted-changes',
  title: 'Uncommitted changes',
  when: 'roles that write code (needsRepo), when a repo has uncommitted changes',
  source: inCore('agents/turn-checks/uncommitted-changes.ts', 'uncommittedChanges'),
  appliesTo: (role) => Boolean(role.needsRepo),
  nudge: 'You left changes uncommitted. Commit them now, with a message that says what changed and why.',
  detect: async ({ workspace, role }, { code }) => uncommittedChanges.appliesTo!(role) && workspace.repos.length > 0 && code.uncommitted(workspace.id),
};
