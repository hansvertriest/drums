import type { AgentId, ToldTurn, WorkspaceId } from '@drums/protocol';

/** What drums sent each agent, turn by turn: only the latest few per agent are kept. */
export interface ToldStore {
  /** Gives the turn the agent's next `seq`, then drops all but the latest `keep` and the latest `start` (`keepTold`). A file it can't read counts as empty. */
  appendTold(workspace: WorkspaceId, agent: AgentId, turn: Omit<ToldTurn, 'seq'>, keep: number): Promise<ToldTurn>;
  /** Oldest first. */
  listTold(workspace: WorkspaceId, agent: AgentId): Promise<ToldTurn[]>;
}
