import type { Proposal } from '@drums/protocol';
import type { ProposalStore } from '../../ports/store.js';
import { clone } from './clone.js';

export function createMemoryProposalStore(): ProposalStore {
  const proposals = new Map<string, Proposal[]>();
  return {
    async createProposal(workspace, draft) {
      const list = proposals.get(workspace) ?? [];
      const proposal = { ...draft, id: `p${list.length + 1}` };
      proposals.set(workspace, [...list, proposal]);
      return clone(proposal);
    },
    async updateProposal(workspace, id, change) {
      const list = proposals.get(workspace) ?? [];
      const current = list.find((proposal) => proposal.id === id);
      if (!current) throw new Error(`No proposal ${id}`);
      const next = change(clone(current));
      proposals.set(workspace, list.map((proposal) => (proposal.id === id ? next : proposal)));
      return clone(next);
    },
    listProposals: async (workspace) => clone(proposals.get(workspace) ?? []),
  };
}
