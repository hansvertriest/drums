import type { ArtifactId, ArtifactSeen, VersionNumber, WorkspaceId } from '@drums/protocol';

/** The user's seen marks on a workspace's artifacts: per artifact, the highest version seen. */
export interface SeenStore {
  /** One per artifact the user has seen any version of. */
  listSeen(workspace: WorkspaceId): Promise<ArtifactSeen[]>;
  /** Raises the mark to `version`, one at a time per workspace; a lower or equal version leaves it. Gives the mark as it now is. */
  raiseSeen(workspace: WorkspaceId, artifact: ArtifactId, version: VersionNumber, at: string): Promise<ArtifactSeen>;
}
