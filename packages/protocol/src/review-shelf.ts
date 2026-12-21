import { z } from 'zod';
import { AgentId, ArtifactId, RoleId, VersionNumber, WorkspaceId } from './ids.js';

/**
 * @entity artifact-seen
 * @holds Per artifact, the highest version the user has seen: workspace id, artifact id, seen version, seen time. Stored on the server.
 * @invariant The seen version only goes up.
 * @invariant It never exceeds the artifact's latest version.
 * @dependsOn artifact
 */
export const ArtifactSeen = z.object({
  workspace: WorkspaceId,
  artifact: ArtifactId,
  version: VersionNumber,
  at: z.iso.datetime(),
});
export type ArtifactSeen = z.infer<typeof ArtifactSeen>;

/** One artifact version waiting for the user's eyes. */
export const ShelfEntry = z.object({
  workspace: WorkspaceId,
  /** The workspace's name: its title, else its goal. */
  workspaceName: z.string(),
  artifact: ArtifactId,
  title: z.string(),
  version: VersionNumber,
  by: AgentId,
  /** The author's name and role, when the agent is still in the workspace. */
  byName: z.string().optional(),
  byRole: RoleId.optional(),
  note: z.string(),
  at: z.iso.datetime(),
});
export type ShelfEntry = z.infer<typeof ShelfEntry>;

/** `GET /api/review-shelf`: newest first. */
export const ReviewShelf = z.array(ShelfEntry);
export type ReviewShelf = z.infer<typeof ReviewShelf>;

/** `POST /api/workspaces/:ws/artifacts/:id/seen`. */
export const MarkSeenRequest = z.object({ version: VersionNumber });
export type MarkSeenRequest = z.infer<typeof MarkSeenRequest>;

