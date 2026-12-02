import type { TurnDraft, TurnRecord, WorkspaceId } from '@drums/protocol';

/** Every finished turn of a workspace, with what it cost. Append-only. */
export interface TurnStore {
  /** Gives the turn the next number. */
  appendTurn(workspace: WorkspaceId, turn: TurnDraft): Promise<TurnRecord>;
  /** Oldest first. */
  listTurns(workspace: WorkspaceId): Promise<TurnRecord[]>;
}
