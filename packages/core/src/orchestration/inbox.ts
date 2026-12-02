import type { AgentId, WorkspaceId } from '@drums/protocol';
import type { AgentRunner } from './agent-runner.js';

/**
 * Task updates on their way to the agent that delegated the tasks. One goes at once if that agent is free;
 * while it runs they wait, and all that waited go together in one message when it stops.
 */
export function createInbox(runner: Pick<AgentRunner, 'deliver' | 'reportError'>) {
  const pending = new Map<string, { workspace: WorkspaceId; agent: AgentId; updates: string[] }>();
  const key = (workspace: WorkspaceId, agent: AgentId) => `${workspace}/${agent}`;

  const flush = async (workspace: WorkspaceId, agent: AgentId) => {
    const entry = pending.get(key(workspace, agent));
    if (!entry || entry.updates.length === 0) return;
    pending.delete(key(workspace, agent));
    const delivery = await runner.deliver(workspace, agent, entry.updates.join('\n\n'));
    if (delivery === 'busy') {
      // Updates that came in meanwhile go after these.
      const later = pending.get(key(workspace, agent))?.updates ?? [];
      pending.set(key(workspace, agent), { workspace, agent, updates: [...entry.updates, ...later] });
    }
    // `failed`: the session couldn't take it and says so in the thread. Trying again would only fail again.
  };

  return {
    async add(workspace: WorkspaceId, agent: AgentId, update: string) {
      const entry = pending.get(key(workspace, agent)) ?? { workspace, agent, updates: [] };
      entry.updates.push(update);
      pending.set(key(workspace, agent), entry);
      await flush(workspace, agent);
    },
    /** The agent stopped: what waited for it goes now. */
    flush,
    pendingFor: (workspace: WorkspaceId, agent: AgentId) => [...(pending.get(key(workspace, agent))?.updates ?? [])],
  };
}

export type Inbox = ReturnType<typeof createInbox>;
