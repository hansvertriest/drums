import type { AnswerSet, ArtifactId, ArtifactMeta, ArtifactVersion, VersionNumber, WorkspaceId } from '@drums/protocol';

/** Artifacts, their immutable versions, and the answers the user sent on a version. */
export interface ArtifactStore {
  /** Gives the artifact the next free id (`a1`, `a2`…). */
  createArtifact(workspace: WorkspaceId, artifact: Omit<ArtifactMeta, 'id'>): Promise<ArtifactMeta>;
  listArtifacts(workspace: WorkspaceId): Promise<ArtifactMeta[]>;
  getArtifact(workspace: WorkspaceId, id: ArtifactId): Promise<ArtifactMeta | undefined>;
  /** Undefined if there is no such artifact. */
  setArtifactArchived(workspace: WorkspaceId, id: ArtifactId, archived: boolean): Promise<ArtifactMeta | undefined>;

  /** False if that version number is taken. Versions are immutable: nothing ever rewrites one. */
  addVersion(workspace: WorkspaceId, artifact: ArtifactId, version: ArtifactVersion, content: string): Promise<boolean>;
  /** Oldest first. */
  listVersions(workspace: WorkspaceId, artifact: ArtifactId): Promise<ArtifactVersion[]>;
  readVersion(workspace: WorkspaceId, artifact: ArtifactId, version: VersionNumber): Promise<string | undefined>;

  getAnswers(workspace: WorkspaceId, artifact: ArtifactId, version: VersionNumber): Promise<AnswerSet | undefined>;
  saveAnswers(workspace: WorkspaceId, set: AnswerSet): Promise<void>;
}
