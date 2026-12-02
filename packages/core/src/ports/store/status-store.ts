import type { StatusMark, StatusMarkDraft, WorkspaceId } from '@drums/protocol';

/** Every status change of every agent in a workspace. Append-only. */
export interface StatusStore {
  appendStatusMark(workspace: WorkspaceId, mark: StatusMarkDraft): Promise<StatusMark>;
  /** Oldest first. */
  listStatusMarks(workspace: WorkspaceId): Promise<StatusMark[]>;
}
