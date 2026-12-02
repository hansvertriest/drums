import type { TurnRecord } from '@drums/protocol';
import type { TurnStore } from '../../ports/store.js';
import { clone } from './clone.js';

export function createMemoryTurnStore(): TurnStore {
  const turns = new Map<string, TurnRecord[]>();
  return {
    async appendTurn(workspace, draft) {
      const list = turns.get(workspace) ?? [];
      const turn = { ...draft, seq: list.length + 1 };
      turns.set(workspace, [...list, turn]);
      return clone(turn);
    },
    listTurns: async (workspace) => clone(turns.get(workspace) ?? []),
  };
}
