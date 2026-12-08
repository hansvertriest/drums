import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { Strategies, StoredStrategy } from '@drums/core';
import { StrategyId, StrategyVersion } from '@drums/protocol';
import { z } from 'zod';
import { readJson, toJson, writeAtomic, writeNew } from '../fs-store/files.js';

const Meta = z.object({ current: z.number().int().nonnegative(), deleted: z.boolean().optional() });
const FILE = /^v(\d+)\.json$/;

const listDir = (dir: string) =>
  readdir(dir).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return [] as string[];
    throw error;
  });

/**
 * `<home>/strategies/<id>/v3.json` per saved version, never rewritten, and `meta.json` with the current
 * version and whether it is deleted. Built-ins' version 0 lives in code, never here.
 */
export function createFsStrategies(home: string): Strategies {
  const root = join(home, 'strategies');
  const folder = (id: string) => join(root, StrategyId.parse(id));
  const metaFile = (id: string) => join(folder(id), 'meta.json');

  const numbers = async (id: string) =>
    (await listDir(folder(id))).flatMap((name) => FILE.exec(name)?.[1] ?? []).map(Number).sort((a, b) => a - b);

  const get = async (id: string): Promise<StoredStrategy | undefined> => {
    const meta = await readJson(metaFile(id), Meta);
    if (!meta) return undefined;
    const read = await Promise.all((await numbers(id)).map((n) => readJson(join(folder(id), `v${n}.json`), StrategyVersion)));
    return { id, current: meta.current, ...(meta.deleted ? { deleted: true } : {}), versions: read.filter((v) => v !== undefined) };
  };

  const setMeta = async (id: string, change: (meta: z.infer<typeof Meta>) => z.infer<typeof Meta>) =>
    writeAtomic(metaFile(id), toJson(change((await readJson(metaFile(id), Meta)) ?? { current: 0 })));

  return {
    async list() {
      const ids = (await listDir(root)).filter((name) => StrategyId.safeParse(name).success);
      const read = await Promise.all(ids.map(get));
      return read.filter((entry) => entry !== undefined);
    },
    get,
    /** Writing the file without overwriting is the claim on a number, so racing saves get different ones. */
    async save(id, draft, source) {
      for (let version = Math.max(0, ...(await numbers(id))) + 1; ; version++) {
        const entry = StrategyVersion.parse({ ...draft, version, savedAt: new Date().toISOString(), ...(source ? { source } : {}) });
        if (await writeNew(join(folder(id), `v${version}.json`), toJson(entry))) {
          await setMeta(id, (meta) => ({ ...meta, current: version }));
          return version;
        }
      }
    },
    remove: (id) => setMeta(id, (meta) => ({ ...meta, deleted: true })),
    reset: (id) => setMeta(id, (meta) => ({ ...meta, current: 0 })),
  };
}
