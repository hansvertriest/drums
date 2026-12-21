/**
 * @mechanic review-shelf
 * @responsibility Decide which artifact versions across all workspaces are waiting for the user's eyes, and record when the user has seen one.
 * @hides A core query service. Hides the one definition of 'waiting': the artifact's latest version, in a workspace and artifact that are not archived, by an agent, that the user has not seen (its seen mark is lower) and has not answered (no feedback from the user on that version or later). Also hides walking all workspaces and the ordering, newest first.
 * @interface Service: `list()` gives entries (workspace id and name, artifact id and title, version, author, note, posted time); `markSeen(workspace, artifact, version)` raises the seen mark and emits `artifact.seen`.
 * @dependsOn artifact-versions, artifact-seen, posts-feed, workspace, event-bus, registry
 * @rejected Each view working out 'unseen' itself (the blue dots in one place, the shelf in another): two definitions that drift. Also rejected: a browser-only shelf over local seen marks, which shows a different shelf on the phone than on the desktop.
 * @invariant A seen mark only goes up, and never past the artifact's latest version.
 */
import type { ArtifactId, ShelfEntry, VersionNumber, Workspace, WorkspaceId } from '@drums/protocol';
import type { ArtifactService } from '../artifacts/artifact-service.js';
import type { ArtifactKindRegistry } from '../artifacts/registry.js';
import { InvalidError, NotFoundError } from '../errors.js';
import type { EventBus } from '../events/event-bus.js';
import type { Clock } from '../ports/clock.js';
import type { SeenStore, WorkspaceStore } from '../ports/store.js';
import type { PostService } from '../posts/post-service.js';

export interface ReviewShelfDeps {
  store: SeenStore & Pick<WorkspaceStore, 'listWorkspaces' | 'getWorkspace'>;
  artifacts: Pick<ArtifactService, 'list' | 'get'>;
  posts: Pick<PostService, 'list'>;
  /** Managed kinds (the branch map) get their versions from drums, not from an agent: they never wait on the shelf. */
  kinds: ArtifactKindRegistry;
  events: EventBus;
  clock: Clock;
}

export interface ReviewShelfService {
  /** What waits for the user, across all workspaces, newest first. */
  list(): Promise<ShelfEntry[]>;
  /** Raises the seen mark to `version`. True if it went up. */
  markSeen(workspace: WorkspaceId, artifact: ArtifactId, version: VersionNumber): Promise<boolean>;
}

const nameOf = (workspace: Workspace) => workspace.title ?? workspace.goal;

export function createReviewShelf({ store, artifacts, posts, kinds, events, clock }: ReviewShelfDeps): ReviewShelfService {
  const waitingIn = async (workspace: Workspace): Promise<ShelfEntry[]> => {
    if (workspace.archivedAt) return [];
    const [list, feed, seen] = await Promise.all([artifacts.list(workspace.id), posts.list(workspace.id), store.listSeen(workspace.id)]);
    /** Per artifact, the highest version the user sent feedback on. */
    const answered = new Map<ArtifactId, number>();
    for (const post of feed) {
      if (post.kind !== 'feedback') continue;
      for (const item of post.items) answered.set(item.artifact, Math.max(answered.get(item.artifact) ?? 0, item.version));
    }
    const seenAt = new Map(seen.map((mark) => [mark.artifact, mark.version]));
    return list.flatMap((artifact): ShelfEntry[] => {
      const latest = artifact.versions.at(-1);
      if (!latest || artifact.archived) return [];
      if (!kinds.has(artifact.kind) || kinds.get(artifact.kind).managed) return [];
      if ((seenAt.get(artifact.id) ?? 0) >= latest.version) return [];
      if ((answered.get(artifact.id) ?? 0) >= latest.version) return [];
      const author = workspace.agents.find((agent) => agent.id === latest.by);
      return [
        {
          workspace: workspace.id,
          workspaceName: nameOf(workspace),
          artifact: artifact.id,
          title: artifact.title,
          version: latest.version,
          by: latest.by,
          ...(author ? { byName: author.name, byRole: author.role } : {}),
          note: latest.note,
          at: latest.at,
        },
      ];
    });
  };

  return {
    async list() {
      const all = await Promise.all((await store.listWorkspaces()).map(waitingIn));
      return all.flat().sort((a, b) => b.at.localeCompare(a.at));
    },
    async markSeen(workspace, id, version) {
      if (!(await store.getWorkspace(workspace))) throw new NotFoundError(`No workspace ${workspace}.`);
      const latest = (await artifacts.get(workspace, id)).versions.at(-1)?.version ?? 0;
      if (version > latest) throw new InvalidError(`Artifact ${id} has no version ${version}.`);
      const before = (await store.listSeen(workspace)).find((mark) => mark.artifact === id)?.version ?? 0;
      const mark = await store.raiseSeen(workspace, id, version, clock.now().toISOString());
      if (mark.version <= before) return false;
      events.emit({ type: 'artifact.seen', workspace, artifact: id, version: mark.version });
      return true;
    },
  };
}
