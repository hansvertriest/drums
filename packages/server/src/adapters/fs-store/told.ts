import { createTurns, type ToldStore } from '@drums/core';
import { ToldTurn } from '@drums/protocol';
import { z } from 'zod';
import { readJson, toJson, writeAtomic } from './files.js';
import type { createPaths } from './paths.js';

/** One file per agent: the latest turns and the last `seq` given, so numbers go on after old turns are dropped. */
const ToldFile = z.object({ last: z.number().int().nonnegative(), turns: z.array(ToldTurn) });

/** `.drums/told/<agent>.json`, rewritten atomically, one change at a time per file. */
export function createToldStore(paths: ReturnType<typeof createPaths>): ToldStore {
  const inTurn = createTurns();
  return {
    appendTold: (workspace, agent, draft, keep) => {
      const file = paths.told(workspace, agent);
      return inTurn(file, async () => {
        const current = (await readJson(file, ToldFile)) ?? { last: 0, turns: [] };
        const turn = ToldTurn.parse({ ...draft, seq: current.last + 1 });
        await writeAtomic(file, toJson({ last: turn.seq, turns: [...current.turns, turn].slice(-keep) }));
        return turn;
      });
    },
    listTold: async (workspace, agent) => (await readJson(paths.told(workspace, agent), ToldFile))?.turns ?? [],
  };
}
