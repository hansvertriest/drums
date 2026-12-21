import { stat } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import type { Folders } from '@drums/core';

/** `Folders` on the file system. */
export function createFsFolders(): Folders {
  return {
    async isFolder(path) {
      if (!isAbsolute(path)) return false;
      return (await stat(path).catch(() => undefined))?.isDirectory() ?? false;
    },
  };
}
