import type { ImageName, WorkspaceId } from '@drums/protocol';

/** Images the user pasted into a message. */
export interface ImageStore {
  /** Where the image is, for an agent to read. */
  saveImage(workspace: WorkspaceId, name: ImageName, bytes: Uint8Array): Promise<string>;
  readImage(workspace: WorkspaceId, name: ImageName): Promise<Uint8Array | undefined>;
}
