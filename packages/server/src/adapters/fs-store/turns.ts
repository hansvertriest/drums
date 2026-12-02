import type { TurnStore } from '@drums/core';
import { TurnRecord } from '@drums/protocol';
import type { createPaths } from './paths.js';
import { createSequence } from './sequence.js';

export function createTurnStore(paths: ReturnType<typeof createPaths>): TurnStore {
  const turns = (workspace: string) => createSequence(() => paths.turns(workspace), TurnRecord);
  return {
    appendTurn: (workspace, draft) => turns(workspace).append(draft),
    listTurns: (workspace) => turns(workspace).list(),
  };
}
