import type { Decision, DecisionDraft, WorkspaceId } from '@drums/protocol';

/** The orchestrator's decision log. Append-only. */
export interface DecisionStore {
  appendDecision(workspace: WorkspaceId, decision: DecisionDraft): Promise<Decision>;
  /** Oldest first. */
  listDecisions(workspace: WorkspaceId): Promise<Decision[]>;
}
