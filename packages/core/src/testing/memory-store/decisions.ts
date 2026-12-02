import type { Decision } from '@drums/protocol';
import type { DecisionStore } from '../../ports/store.js';
import { clone } from './clone.js';

export function createMemoryDecisionStore(): DecisionStore {
  const decisions = new Map<string, Decision[]>();
  return {
    async appendDecision(workspace, draft) {
      const list = decisions.get(workspace) ?? [];
      const decision = { ...draft, seq: list.length + 1 };
      decisions.set(workspace, [...list, decision]);
      return clone(decision);
    },
    listDecisions: async (workspace) => clone(decisions.get(workspace) ?? []),
  };
}
