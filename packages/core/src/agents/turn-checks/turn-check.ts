/**
 * @mechanic turn-checks
 * @responsibility Check what a turn left undone and nudge the agent.
 * @hides What each check looks at, how often a turn may be nudged, and what drums does itself when a nudge is ignored.
 * @interface a check is an id, a nudge and `detect` (plus `whenIgnored`); the end of a turn in, at most one nudge message out.
 * @dependsOn agent, post, posts-feed, registry, workspace
 */
import type { Agent, AgentId, Post, Workspace, WorkspaceId } from '@drums/protocol';
import type { CodeService } from '../../code/code-service.js';
import type { RoleDefinition } from '../../roles/role-definition.js';

/** A turn that ended, as far as the checks can see it. */
export interface EndedTurn {
  workspace: Workspace;
  agent: Agent;
  role: RoleDefinition;
  /** Files its tool calls are known to have written: relative to the workspace folder when inside it. */
  writes: readonly string[];
  /** What this agent posted during the turn. */
  posts: readonly Post[];
}

/** What checks may call. Services only, as with tools. */
export interface TurnCheckServices {
  code: Pick<CodeService, 'uncommitted' | 'modelChecks'>;
  /** Whether an agent working on a task still owes a report: it neither reported back nor waits on an answer. */
  tasks: { owesReport(workspace: WorkspaceId, agent: AgentId): boolean };
}

/**
 * Prompts are followed most of the time, not always, so the app checks when a turn ends (spec §4.3).
 * Add a check: one new file in this folder, one line in `registry.ts`.
 */
export interface TurnCheck {
  /** Stable: the anatomy lists it as `nudge:<id>`. */
  id: string;
  /** For the anatomy in Settings: a few words, when it nudges, and where it is defined. */
  title: string;
  when: string;
  source: string;
  /** The roles it can nudge at all. Every role without it. `detect` checks it too. */
  appliesTo?(role: RoleDefinition): boolean;
  /** One or two short sentences to the agent. */
  nudge: string;
  /** Whether the turn left something undone. Lines it returns go under the nudge, saying what exactly. */
  detect(turn: EndedTurn, services: TurnCheckServices): Promise<boolean | { lines: string[] }>;
  /** What drums does itself if `detect` still holds after the nudge's turn. Without it, the nudge is all there is. */
  whenIgnored?(turn: EndedTurn, services: TurnCheckServices): Promise<void>;
}
