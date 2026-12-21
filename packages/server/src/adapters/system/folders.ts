import { mkdir, readFile, realpath, rename, stat, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, relative, sep } from 'node:path';
import type { Folders } from '@drums/core';
import { z } from 'zod';

export interface FsFoldersOptions {
  /** The user's home folder: sessions only work inside it. */
  home: string;
  /** Where the folders the user trusted are kept, as a JSON list. */
  trustFile: string;
  /** Folders trusted without asking: the configured repos. */
  trusted?: readonly string[];
}

const TrustList = z.array(z.string());

/** `Folders` on the file system. Trust is a JSON list of real paths, written whole on each change. */
export function createFsFolders({ home, trustFile, trusted = [] }: FsFoldersOptions): Folders {
  const realPath = async (path: string) => {
    if (!isAbsolute(path)) return undefined;
    const real = await realpath(path).catch(() => undefined);
    return real && (await stat(real).catch(() => undefined))?.isDirectory() ? real : undefined;
  };
  const realHome = realpath(home).catch(() => home);
  const configured = Promise.all(trusted.map(async (path) => (await realPath(path)) ?? path));
  const read = async () => TrustList.catch([]).parse(JSON.parse(await readFile(trustFile, 'utf8').catch(() => '[]')));
  let writing = Promise.resolve();

  return {
    isFolder: async (path) => (await realPath(path)) !== undefined,
    realPath,
    async inHome(path) {
      const inside = relative(await realHome, path);
      return inside !== '' && !inside.startsWith(`..${sep}`) && inside !== '..' && !isAbsolute(inside);
    },
    async trusted(path) {
      return (await configured).includes(path) || (await read()).includes(path);
    },
    trust(path) {
      // One write at a time, so two confirmations can't drop each other.
      writing = writing.catch(() => undefined).then(async () => {
        const list = await read();
        if (list.includes(path)) return;
        await mkdir(dirname(trustFile), { recursive: true });
        const tmp = `${trustFile}.${process.pid}.tmp`;
        await writeFile(tmp, `${JSON.stringify([...list, path], null, 2)}\n`);
        await rename(tmp, trustFile);
      });
      return writing;
    },
  };
}
