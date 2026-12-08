import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { RolePrompts } from '@drums/core';
import { z } from 'zod';
import { readJson, readText, toJson, writeAtomic, writeNew } from '../fs-store/files.js';

/** Role ids become folder names. */
const RoleFolder = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
const Current = z.object({ version: z.number().int().nonnegative() });
/** `v3.json` beside `v3.md`: where a version came from, when it wasn't typed in Settings. */
const VersionMeta = z.object({ source: z.string() });
const FILE = /^v(\d+)\.md$/;

/**
 * `<home>/roles/<role>/v3.md` per saved version, never rewritten, and `current.json` saying which one new
 * agents use. A version edited by hand is read as it is the next time an agent starts on it.
 */
export function createFsRolePrompts(home: string): RolePrompts {
  const folder = (role: string) => join(home, 'roles', RoleFolder.parse(role));
  const versionFile = (role: string, version: number) => join(folder(role), `v${version}.md`);

  const versions = async (role: string): Promise<number[]> => {
    const names = await readdir(folder(role)).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return [] as string[];
      throw error;
    });
    return names.flatMap((name) => FILE.exec(name)?.[1] ?? []).map(Number).sort((a, b) => a - b);
  };

  const setCurrent = (role: string, version: number) => writeAtomic(join(folder(role), 'current.json'), toJson({ version }));

  return {
    current: async (role) => (await readJson(join(folder(role), 'current.json'), Current))?.version ?? 0,
    get: async (role, version) => (version === 0 ? undefined : readText(versionFile(role, version))),
    async history(role) {
      return Promise.all(
        (await versions(role)).map(async (version) => {
          const meta = await readJson(join(folder(role), `v${version}.json`), VersionMeta);
          return { version, savedAt: (await stat(versionFile(role, version))).mtime.toISOString(), ...(meta ? { source: meta.source } : {}) };
        }),
      );
    },
    /** Writing the file without overwriting is the claim on a number, so racing saves get different ones. */
    async save(role, approach, source) {
      for (let version = Math.max(0, ...(await versions(role))) + 1; ; version++) {
        if (await writeNew(versionFile(role, version), approach)) {
          if (source) await writeAtomic(join(folder(role), `v${version}.json`), toJson({ source }));
          await setCurrent(role, version);
          return version;
        }
      }
    },
    reset: (role) => setCurrent(role, 0),
  };
}
