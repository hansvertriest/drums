import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { Strategies, StoredStrategy } from '@drums/core';
import { StrategyId, StrategyVersion } from '@drums/protocol';
import { z } from 'zod';
import { readJson, readText, toJson, writeAtomic, writeNew } from '../fs-store/files.js';

const Meta = z.object({ current: z.number().int().nonnegative(), deleted: z.boolean().optional() });
const FILE = /^v(\d+)\.json$/;

const listDir = (dir: string) =>
  readdir(dir).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return [] as string[];
    throw error;
  });

const message = (error: unknown) => (error instanceof z.ZodError ? z.prettifyError(error) : error instanceof Error ? error.message : String(error));

/**
 * `<home>/strategies/<id>/v3.json` per saved version, never rewritten, and `meta.json` with the current
 * version and whether it is deleted. Built-ins' version 0 lives in code, never here.
 *
 * A folder may also be written by hand: `v1.json` with just the draft and no `meta.json`. Then the
 * highest version is current, `version` comes from the file name and `savedAt` from the file's mtime.
 * A version file that can't be read is skipped with a warning, so one bad file never breaks the list.
 */
export function createFsStrategies(home: string, warn: (message: string) => void = (text) => console.warn(`drums: ${text}`)): Strategies {
  const root = join(home, 'strategies');
  const folder = (id: string) => join(root, StrategyId.parse(id));
  const metaFile = (id: string) => join(folder(id), 'meta.json');

  const numbers = async (id: string) =>
    (await listDir(folder(id))).flatMap((name) => FILE.exec(name)?.[1] ?? []).map(Number).sort((a, b) => a - b);

  const readVersion = async (id: string, version: number): Promise<StrategyVersion | undefined> => {
    const file = join(folder(id), `v${version}.json`);
    try {
      const text = await readText(file);
      if (text === undefined) return undefined;
      const raw: unknown = JSON.parse(text);
      const written = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
      const savedAt = written.savedAt ?? (await stat(file)).mtime.toISOString();
      return StrategyVersion.parse({ ...written, version: written.version ?? version, savedAt });
    } catch (error) {
      warn(`skipped strategy version ${file}: ${message(error)}`);
      return undefined;
    }
  };

  const get = async (id: string): Promise<StoredStrategy | undefined> => {
    const meta = await readJson(metaFile(id), Meta).catch((error: unknown) => {
      warn(message(error));
      return undefined;
    });
    const read = (await Promise.all((await numbers(id)).map((n) => readVersion(id, n)))).filter((v) => v !== undefined);
    if (!meta && read.length === 0) return undefined;
    const current = meta?.current ?? Math.max(...read.map((v) => v.version));
    return { id, current, ...(meta?.deleted ? { deleted: true } : {}), versions: read };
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
