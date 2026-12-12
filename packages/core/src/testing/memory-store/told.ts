import type { ToldTurn } from '@drums/protocol';
import type { ToldStore } from '../../ports/store.js';
import { keepTold } from '../../told/told-log.js';
import { clone } from './clone.js';

export function createMemoryToldStore(): ToldStore {
  const byAgent = new Map<string, { last: number; turns: ToldTurn[] }>();
  return {
    async appendTold(workspace, agent, draft, keep) {
      const key = `${workspace}/${agent}`;
      const log = byAgent.get(key) ?? { last: 0, turns: [] };
      const turn = { ...draft, seq: log.last + 1 };
      byAgent.set(key, { last: turn.seq, turns: keepTold([...log.turns, turn], keep) });
      return clone(turn);
    },
    listTold: async (workspace, agent) => clone(byAgent.get(`${workspace}/${agent}`)?.turns ?? []),
  };
}
