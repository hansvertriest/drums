import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { createTurns } from '@drums/core';
import type { z } from 'zod';
import { readJson, toJson, writeAtomic, writeNew } from './files.js';

/**
 * A folder of records named by a prefix and a number (`t3.json`, `p2.json`): one file each, rewritten
 * atomically as it changes. Writing a new file without overwriting is the claim on a number, so racing
 * creates get different ids, and changes to one record happen one at a time.
 */
export function createNumberedRecords<T extends { id: string }>(prefix: string, label: string, schema: z.ZodType<T>) {
  const FILE = new RegExp(`^${prefix}(\\d+)\\.json$`);
  const inTurn = createTurns();

  const numbers = async (dir: string): Promise<number[]> => {
    const names = await readdir(dir).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return [] as string[];
      throw error;
    });
    return names.flatMap((name) => {
      const match = FILE.exec(name);
      return match ? [Number(match[1])] : [];
    });
  };

  return {
    async create(dir: string, draft: Omit<T, 'id'>): Promise<T> {
      for (let n = Math.max(0, ...(await numbers(dir))) + 1; ; n++) {
        const record = schema.parse({ ...draft, id: `${prefix}${n}` });
        if (await writeNew(join(dir, `${record.id}.json`), toJson(record))) return record;
      }
    },
    update: (file: string, id: string, change: (record: T) => T) =>
      inTurn(file, async () => {
        const current = await readJson(file, schema);
        if (!current) throw new Error(`No ${label} ${id}`);
        const next = schema.parse(change(current));
        await writeAtomic(file, toJson(next));
        return next;
      }),
    read: async (file: string) => readJson(file, schema),
    async list(dir: string): Promise<T[]> {
      const sorted = (await numbers(dir)).sort((a, b) => a - b);
      const records = await Promise.all(sorted.map((n) => readJson(join(dir, `${prefix}${n}.json`), schema)));
      return records.filter((record) => record !== undefined);
    },
  };
}
