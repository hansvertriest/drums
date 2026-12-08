import type { Proposal, ProposalDraft, ProposalId, WorkspaceId } from '@drums/protocol';

/** The changes proposed in a workspace's retrospectives. */
export interface ProposalStore {
  /** Gives the proposal the next free id (`p1`, `p2`…). */
  createProposal(workspace: WorkspaceId, proposal: ProposalDraft): Promise<Proposal>;
  /** Read, change and write, one at a time per proposal. Throws if there is no such proposal. */
  updateProposal(workspace: WorkspaceId, id: ProposalId, change: (proposal: Proposal) => Proposal): Promise<Proposal>;
  /** Oldest first. */
  listProposals(workspace: WorkspaceId): Promise<Proposal[]>;
}
