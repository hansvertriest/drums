import type { DecisionStore } from '@drums/core';
import { Decision } from '@drums/protocol';
import type { createPaths } from './paths.js';
import { createSequence } from './sequence.js';

export function createDecisionStore(paths: ReturnType<typeof createPaths>): DecisionStore {
  const decisions = (workspace: string) => createSequence(() => paths.decisions(workspace), Decision);
  return {
    appendDecision: (workspace, draft) => decisions(workspace).append(draft),
    listDecisions: (workspace) => decisions(workspace).list(),
  };
}
