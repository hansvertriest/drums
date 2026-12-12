import { rm, stat } from 'node:fs/promises';
import type { DesignFiles } from '@drums/core';

const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';

/** The design files on disk: their modification time, and removing them. */
export function createFsDesignFiles(): DesignFiles {
  return {
    async writtenAt(path) {
      try {
        return (await stat(path)).mtime;
      } catch (error) {
        if (missing(error)) return undefined;
        throw error;
      }
    },
    remove: (path) => rm(path, { force: true }),
  };
}
