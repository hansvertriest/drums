import type { RoleId } from '@drums/protocol';
import type { RoleCandidate, RolePick, RolePickAnswer, RolePicker } from '../ports/role-picker.js';
import type { RoleRegistry } from './registry.js';

export interface PickRoleDeps {
  picker: RolePicker;
  roles: RoleRegistry;
  /** Used when the picker returns nothing usable, or fails (spec §4.4). */
  fallback: RoleId;
}

/**
 * From the registry's summaries, so a new role is picked up by itself. A role that needs a repo, or writes designs
 * of a repo's model, only with repos attached; never the orchestrator.
 */
const candidatesFor = (roles: RoleRegistry, hasRepos: boolean): RoleCandidate[] =>
  roles
    .list()
    .filter((role) => !role.orchestrates && (hasRepos || (!role.needsRepo && !role.writesDesigns)))
    .map(({ id, summary }) => ({ id, summary }));

/** Only candidates, one agent per role, and an instruction to work from whatever the model wrote. */
function usablePicks(picks: readonly RolePick[], candidates: readonly RoleCandidate[], instruction: string): RolePick[] {
  const seen = new Set<RoleId>();
  return picks.flatMap((pick) => {
    if (seen.has(pick.role) || !candidates.some((candidate) => candidate.id === pick.role)) return [];
    seen.add(pick.role);
    return [{ role: pick.role, instruction: pick.instruction.trim() || instruction }];
  });
}

/** New workspace: the roles a goal needs and a title for it, from the same call that Add agent uses. */
export async function pickRoles(
  { picker, roles, fallback }: PickRoleDeps,
  { goal, hasRepos, strategies }: { goal: string; hasRepos: boolean; strategies?: Array<{ id: string; whenToUse: string }> | undefined },
): Promise<{ picks: RolePick[]; title?: string; strategy?: string }> {
  const candidates = candidatesFor(roles, hasRepos);
  const offered = strategies && strategies.length > 0 ? { strategies } : {};
  const answer = await picker.pick({ goal, candidates, hasRepos, ...offered }).catch((): RolePickAnswer => ({ picks: [] }));
  const usable = usablePicks(answer.picks, candidates, goal);
  const title = answer.title?.trim();
  // Only a strategy that was offered: anything else is the model's invention.
  const strategy = strategies?.some((s) => s.id === answer.strategy) ? answer.strategy : undefined;
  return { picks: usable.length > 0 ? usable : [{ role: fallback, instruction: goal }], ...(title ? { title } : {}), ...(strategy ? { strategy } : {}) };
}

/** Add agent: exactly one role for an instruction, given where the workspace stands. */
export async function pickOneRole(
  { picker, roles, fallback }: PickRoleDeps,
  { instruction, overview, hasRepos }: { instruction: string; overview: string; hasRepos: boolean },
): Promise<RolePick> {
  const candidates = candidatesFor(roles, hasRepos);
  const { picks } = await picker.pick({ goal: instruction, overview, candidates, hasRepos, exactlyOne: true }).catch(() => ({ picks: [] }));
  return usablePicks(picks, candidates, instruction)[0] ?? { role: fallback, instruction };
}
