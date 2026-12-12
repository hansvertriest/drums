import type { AgentId, WorkspaceId } from '@drums/protocol';
import { asTold, joinTold, type Sayable, type Told } from '../told/told.js';
import type { AgentRunner } from './agent-runner.js';

/**
 * Task updates on their way to the agent that delegated the tasks. One goes at once if that agent is free;
 * while it runs they wait, and all that waited go together in one message when it stops.
 */
export function createInbox(runner: Pick<AgentRunner, 'deliver' | 'reportError'>, held: (workspace: WorkspaceId) => boolean = () => false) {
  const pending = new Map<string, { workspace: WorkspaceId; agent: AgentId; updates: Told[] }>();
  const key = (workspace: WorkspaceId, agent: AgentId) => `${workspace}/${agent}`;

  const flush = async (workspace: WorkspaceId, agent: AgentId) => {
    const entry = pending.get(key(workspace, agent));
    // While the usage limit holds the workspace, updates wait: waking an agent would only hit it again.
    if (!entry || entry.updates.length === 0 || held(workspace)) return;
    pending.delete(key(workspace, agent));
    const delivery = await runner.deliver(workspace, agent, joinTold(entry.updates));
    if (delivery === 'busy') {
      // Updates that came in meanwhile go after these.
      const later = pending.get(key(workspace, agent))?.updates ?? [];
      pending.set(key(workspace, agent), { workspace, agent, updates: [...entry.updates, ...later] });
    }
    // `failed`: the session couldn't take it and says so in the thread. Trying again would only fail again.
  };

  return {
    async add(workspace: WorkspaceId, agent: AgentId, update: Sayable) {
      const entry = pending.get(key(workspace, agent)) ?? { workspace, agent, updates: [] };
      entry.updates.push(asTold(update));
      pending.set(key(workspace, agent), entry);
      await flush(workspace, agent);
    },
    /** The agent stopped: what waited for it goes now. */
    flush,
    /** The agent is closed: nothing waits for it any more. */
    forget: (workspace: WorkspaceId, agent: AgentId) => void pending.delete(key(workspace, agent)),
    pendingFor: (workspace: WorkspaceId, agent: AgentId) => (pending.get(key(workspace, agent))?.updates ?? []).map((update) => update.text),
    /** The hold is lifted: everything that waited in this workspace goes. */
    async flushWorkspace(workspace: WorkspaceId) {
      for (const entry of [...pending.values()].filter((e) => e.workspace === workspace)) await flush(workspace, entry.agent);
    },
  };
}

export type Inbox = ReturnType<typeof createInbox>;
