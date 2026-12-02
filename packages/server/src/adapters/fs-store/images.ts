import { readFile } from 'node:fs/promises';
import type { ImageStore } from '@drums/core';
import { writeNew } from './files.js';
import type { createPaths } from './paths.js';

export function createImageStore(paths: ReturnType<typeof createPaths>): ImageStore {
  return {
    async saveImage(workspace, name, bytes) {
      const path = paths.image(workspace, name);
      if (!(await writeNew(path, bytes))) throw new Error(`Image ${name} already exists.`);
      return path;
    },
    readImage: (workspace, name) =>
      readFile(paths.image(workspace, name)).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return undefined;
        throw error;
      }),
  };
}
