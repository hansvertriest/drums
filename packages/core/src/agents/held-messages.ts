import type { AgentId, HeldMessage, WorkspaceId } from '@drums/protocol';
import { NotFoundError } from '../errors.js';
import type { EventBus } from '../events/event-bus.js';
import type { Clock } from '../ports/clock.js';

/** A message on its way to an agent, sent at once or held until its turn ends (spec §5.2). */
export interface Outgoing {
  /** What the agent gets. Held ones for the same agent are joined, in order, into one message. */
  text: string;
  /** What the thread and the API show while it is held. */
  shown: Omit<HeldMessage, 'id' | 'agent' | 'at'>;
  /** Right before it goes, such as its thread entry. */
  before?(): Promise<void>;
  /** Once the agent took it, such as marking answers sent. */
  after?(): Promise<void>;
}

interface Entry {
  held: HeldMessage;
  outgoing: Outgoing;
}

export type HeldMessages = ReturnType<typeof createHeldMessages>;

/** Per workspace, in memory: a restart drops them, and recovery leaves nothing running anyway. */
export function createHeldMessages({ events, clock }: { events: EventBus; clock: Clock }) {
  const byWorkspace = new Map<WorkspaceId, Entry[]>();
  // Not from `Ids`: a held message must not shift the ids of what comes next.
  let count = 0;

  const list = (workspace: WorkspaceId): HeldMessage[] => (byWorkspace.get(workspace) ?? []).map((entry) => entry.held);
  const announce = (workspace: WorkspaceId) => events.emit({ type: 'held.changed', workspace, held: list(workspace) });
  const keep = (workspace: WorkspaceId, entries: Entry[]) => {
    if (entries.length > 0) byWorkspace.set(workspace, entries);
    else byWorkspace.delete(workspace);
    announce(workspace);
  };

  return {
    list,
    has: (workspace: WorkspaceId, agent: AgentId) => (byWorkspace.get(workspace) ?? []).some((entry) => entry.held.agent === agent),
    /** Synchronous, so the claim check before it and the hold happen in one go. */
    add(workspace: WorkspaceId, agent: AgentId, outgoing: Outgoing): HeldMessage {
      const held: HeldMessage = { ...outgoing.shown, id: `held-${++count}`, agent, at: clock.now().toISOString() };
      keep(workspace, [...(byWorkspace.get(workspace) ?? []), { held, outgoing }]);
      return held;
    },
    /** Everything held for this agent, oldest first, and no longer held. */
    take(workspace: WorkspaceId, agent: AgentId): Outgoing[] {
      const entries = byWorkspace.get(workspace) ?? [];
      const taken = entries.filter((entry) => entry.held.agent === agent);
      if (taken.length === 0) return [];
      keep(workspace, entries.filter((entry) => entry.held.agent !== agent));
      return taken.map((entry) => entry.outgoing);
    },
    cancel(workspace: WorkspaceId, id: string) {
      const entries = byWorkspace.get(workspace) ?? [];
      if (!entries.some((entry) => entry.held.id === id)) throw new NotFoundError(`Nothing held as ${id}: it may have gone out already.`);
      keep(workspace, entries.filter((entry) => entry.held.id !== id));
    },
    /** For a closed agent or a paused workspace. */
    drop(workspace: WorkspaceId, agent?: AgentId) {
      const entries = byWorkspace.get(workspace) ?? [];
      const left = agent === undefined ? [] : entries.filter((entry) => entry.held.agent !== agent);
      if (left.length !== entries.length) keep(workspace, left);
    },
  };
}
