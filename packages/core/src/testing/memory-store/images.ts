import type { ImageStore } from '../../ports/store.js';
import { key } from './clone.js';

export function createMemoryImageStore(): ImageStore {
  const images = new Map<string, Uint8Array>();
  return {
    async saveImage(workspace, name, bytes) {
      images.set(key(workspace, name), bytes);
      return `/workspaces/${workspace}/.drums/images/${name}`;
    },
    readImage: async (workspace, name) => images.get(key(workspace, name)),
  };
}
