import type { ProposalStore } from '@drums/core';
import { Proposal } from '@drums/protocol';
import { createNumberedRecords } from './numbered.js';
import type { createPaths } from './paths.js';

/** `.drums/proposals/p2.json`, one file per proposal, rewritten atomically as its status changes. */
export function createProposalStore(paths: ReturnType<typeof createPaths>): ProposalStore {
  const records = createNumberedRecords('p', 'proposal', Proposal);
  return {
    createProposal: (workspace, draft) => records.create(paths.proposals(workspace), draft),
    updateProposal: async (workspace, id, change) => records.update(paths.proposal(workspace, id), id, change),
    listProposals: (workspace) => records.list(paths.proposals(workspace)),
  };
}
