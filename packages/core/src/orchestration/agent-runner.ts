import type { Agent, AgentId, PermissionRequest, RoleId, WorkspaceId } from '@drums/protocol';
import { ConflictError } from '../errors.js';
import type { AgentOpening, AgentService, TaskLink } from '../agents/index.js';
import type { WorkspaceStore } from '../ports/store.js';
import type { Sayable } from '../told/told.js';

/** `busy`: it runs or is held, so try again when it stops. `failed`: its session could not take it (an error step says why). */
export type Delivery = 'delivered' | 'busy' | 'failed';

/** All orchestration may do to agents. It learns what they do only from events. */
export interface AgentRunner {
  startForTask(workspace: WorkspaceId, role: RoleId, opening: AgentOpening, link: TaskLink): Promise<Agent>;
  deliver(workspace: WorkspaceId, agent: AgentId, text: Sayable): Promise<Delivery>;
  find(workspace: WorkspaceId, agent: AgentId): Promise<Agent | undefined>;
  close(workspace: WorkspaceId, agent: AgentId): Promise<void>;
  /** It runs, or something is held for it: closing it now would lose that. */
  busy(workspace: WorkspaceId, agent: AgentId): boolean;
  reportError(workspace: WorkspaceId, agent: AgentId, text: string): Promise<void>;
  /** Ends the agent's session; its next message opens a fresh one, with the overview and its briefing. */
  resetSession(workspace: WorkspaceId, agent: AgentId): Promise<void>;
  /** From its next turn on, the agent may make at most this many model calls a turn. Its session carries on. */
  limitCalls(workspace: WorkspaceId, agent: AgentId, calls: number): Promise<void>;
  /** An allow/deny row for the user; the agent shows as needing them until it is answered. */
  addGate(workspace: WorkspaceId, agent: AgentId, row: Pick<PermissionRequest, 'title' | 'detail' | 'gate'>): Promise<void>;
  /** Needs input, with this note: at once, or when the agent's turn ends if it runs. */
  askUser(workspace: WorkspaceId, agent: AgentId, title: string, message: string): Promise<void>;
}

/** `AgentRunner` over the agent service: the one place orchestration touches it. */
export function createAgentRunner(agents: AgentService, store: Pick<WorkspaceStore, 'getWorkspace'>): AgentRunner {
  return {
    startForTask: async (workspace, role, opening, link) => (await agents.startForTask(workspace, role, opening, link)).agent,
    async deliver(workspace, agent, text) {
      try {
        await agents.reserve(workspace, [agent]);
      } catch (error) {
        if (error instanceof ConflictError) return 'busy';
        throw error;
      }
      return (await agents.deliver(workspace, agent, text)) ? 'delivered' : 'failed';
    },
    find: async (workspace, agent) => (await store.getWorkspace(workspace))?.agents.find((a) => a.id === agent),
    close: (workspace, agent) => agents.close(workspace, agent),
    busy: (workspace, agent) => agents.busy(workspace, agent),
    reportError: (workspace, agent, text) => agents.reportError(workspace, agent, text),
    resetSession: (workspace, agent) => agents.restartSession(workspace, agent),
    limitCalls: (workspace, agent, calls) => agents.limitCalls(workspace, agent, calls),
    addGate: (workspace, agent, row) => agents.addGate(workspace, agent, row),
    askUser: (workspace, agent, title, message) => agents.askUser(workspace, agent, title, message),
  };
}
