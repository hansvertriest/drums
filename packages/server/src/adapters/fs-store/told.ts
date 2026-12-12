import { createTurns, keepTold, type ToldStore } from '@drums/core';
import { ToldTurn } from '@drums/protocol';
import { z } from 'zod';
import { readJson, readText, toJson, writeAtomic } from './files.js';
import type { createPaths } from './paths.js';

/** One file per agent: the latest turns and the last `seq` given, so numbers go on after old turns are dropped. */
const ToldFile = z.object({ last: z.number().int().nonnegative(), turns: z.array(ToldTurn) });
type ToldFile = z.infer<typeof ToldFile>;

const warnOnStderr = (text: string) => console.warn(`drums: ${text}`);

/**
 * `.drums/told/<agent>.json`, rewritten atomically, one change at a time per file. The record is bookkeeping:
 * a file that can't be read counts as empty (numbering on from its `last` if it still has one), said once per file, and the next turn writes over it.
 */
export function createToldStore(paths: ReturnType<typeof createPaths>, warn: (message: string) => void = warnOnStderr): ToldStore {
  const inTurn = createTurns();
  const warned = new Set<string>();
  const read = async (file: string): Promise<ToldFile> => {
    try {
      return (await readJson(file, ToldFile)) ?? { last: 0, turns: [] };
    } catch (error) {
      if (!warned.has(file)) {
        warned.add(file);
        warn(`${error instanceof Error ? error.message : String(error)}. Its turns are dropped; the next one starts it over.`);
      }
      // Numbers go on from the last one given, when the file still says it, so the next turns don't reuse them.
      const last = Number(/"last"\s*:\s*(\d+)/.exec((await readText(file).catch(() => undefined)) ?? '')?.[1] ?? 0);
      return { last, turns: [] };
    }
  };
  return {
    appendTold: (workspace, agent, draft, keep) => {
      const file = paths.told(workspace, agent);
      return inTurn(file, async () => {
        const current = await read(file);
        const turn = ToldTurn.parse({ ...draft, seq: current.last + 1 });
        await writeAtomic(file, toJson({ last: turn.seq, turns: keepTold([...current.turns, turn], keep) }));
        warned.delete(file);
        return turn;
      });
    },
    listTold: async (workspace, agent) => (await read(paths.told(workspace, agent))).turns,
  };
}
