import type { ArtifactKindId, CustomRoleSettings, RoleId, TaskKind, ToolId } from '@drums/protocol';
import type { SystemAccess } from '../ports/agent-backend.js';

/** A role is data plus a prompt, so adding one never touches the core. The prompt is `composePrompt(approach, shared)`. */
export interface RoleDefinition {
  id: RoleId;
  name: string;
  /** Used by the role picker to choose roles. */
  summary: string;
  /**
   * The role's own part of its prompt: who it is and how it works. This is what the user can override
   * per role (version 0 is this text), so it holds nothing every role needs.
   */
  approach: string;
  /** The blocks every role shares (the code, working together, the artifact contract). Locked: never overridden. */
  shared: readonly string[];
  /** Which registered tools it gets. */
  tools: ToolId[];
  needsRepo?: boolean;
  /** A handover to this role waits for the user's OK. */
  handoverNeedsOk?: boolean;
  /** What it can touch besides `tools`. Without this, nothing. */
  access?: SystemAccess;
  defaultArtifactKind?: ArtifactKindId;
  /**
   * Leads an orchestrated workspace. Started only there, never picked for a goal or handed work to.
   * It gets a briefing when its session starts fresh, and its session starts fresh when its context grows too big.
   */
  orchestrates?: boolean;
  /** What a task delegated to this role is, unless the orchestrator says otherwise. */
  defaultTaskKind?: TaskKind;
  /** Writes dyffle designs: its overview lists each repo's design path (spec §7). */
  writesDesigns?: boolean;
  /**
   * Its own rules for a model-aware repo, after the shared ones in the overview's "working in the model" (D3).
   * An orchestrating role builds nothing, so for it these replace the shared ones.
   */
  modelRules?: readonly string[];
  /**
   * Talks to the user even on a delegated task: its `request_input` asks the user (Needs input) instead of the
   * agent that delegated the task, and its task stays running while it waits. Code-only, like `writesDesigns`.
   */
  talksToUser?: boolean;
}

/** A custom role's role.json fields besides its approach. */
export function settingsOf(role: RoleDefinition): CustomRoleSettings {
  const { name, summary, tools, access, needsRepo, handoverNeedsOk, defaultArtifactKind, defaultTaskKind } = role;
  return {
    name,
    summary,
    tools: [...tools],
    ...(access !== undefined ? { access } : {}),
    ...(needsRepo !== undefined ? { needsRepo } : {}),
    ...(handoverNeedsOk !== undefined ? { handoverNeedsOk } : {}),
    ...(defaultArtifactKind !== undefined ? { defaultArtifactKind } : {}),
    ...(defaultTaskKind !== undefined ? { defaultTaskKind } : {}),
  };
}
