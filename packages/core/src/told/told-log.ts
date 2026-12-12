import type { AgentId, ToldPart, ToldTurn, ToldTurnKind, ToldTurns, WorkspaceId } from '@drums/protocol';
import { NotFoundError } from '../errors.js';
import type { Clock } from '../ports/clock.js';
import type { ToldStore, WorkspaceStore } from '../ports/store.js';

/** Turns kept per agent, besides its latest `start`: "What it was told" is about recent turns, and each one holds the whole overview. */
export const TOLD_TURNS_KEPT = 30;

/**
 * The latest `keep` turns, plus the latest `start` when it is older than those: the system prompt stays in the
 * record however long the session runs. For the stores, so each keeps the same turns.
 */
export function keepTold(turns: readonly ToldTurn[], keep: number): ToldTurn[] {
  const latest = turns.slice(-keep);
  if (latest.some((turn) => turn.kind === 'start')) return latest;
  const start = turns.filter((turn) => turn.kind === 'start').at(-1);
  return start ? [start, ...latest] : latest;
}

export type ToldLog = ReturnType<typeof createToldLog>;

/** Writes down what drums sent each agent, and reads it back. */
export function createToldLog({ store, clock }: { store: ToldStore & Pick<WorkspaceStore, 'getWorkspace'>; clock: Clock }) {
  return {
    /** Never rejects: bookkeeping must not stop a message going out. */
    async record(workspace: WorkspaceId, agent: AgentId, kind: ToldTurnKind, parts: readonly ToldPart[]): Promise<void> {
      const approxTokens = parts.reduce((sum, part) => sum + (part.sent ? part.approxTokens : 0), 0);
      await store.appendTold(workspace, agent, { at: clock.now().toISOString(), kind, parts: [...parts], approxTokens }, TOLD_TURNS_KEPT).catch(() => undefined);
    },
    async list(workspace: WorkspaceId, agent: AgentId): Promise<ToldTurns> {
      const found = await store.getWorkspace(workspace);
      if (!found) throw new NotFoundError(`No workspace ${workspace}.`);
      if (!found.agents.some((entry) => entry.id === agent)) throw new NotFoundError(`No agent ${agent} in ${workspace}.`);
      return { agent, turns: await store.listTold(workspace, agent) };
    },
  };
}
