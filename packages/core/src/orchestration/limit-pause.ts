import type { AgentId, Task, WorkspaceId } from '@drums/protocol';
import { inCore, type MessageBlock } from '../anatomy/block.js';
import type { Clock } from '../ports/clock.js';
import type { Timers } from '../ports/timers.js';
import type { AgentRunner } from './agent-runner.js';
import { toldWrapper } from '../told/told.js';
import type { TaskService } from './task-service.js';

/** What a paused agent is told when the limit has reset: in the same session, so it keeps its context. */
export const CARRY_ON = 'The usage limit has reset. Carry on where you stopped.';

export const carryOnMessage: MessageBlock = {
  id: 'message:carry-on',
  title: 'Carry on',
  source: inCore('orchestration/limit-pause.ts', 'CARRY_ON'),
  where: 'on-event',
  when: 'the usage limit paused the agent mid-turn and has reset',
  description: 'Tells it, in the same session, to carry on where it stopped.',
  text: CARRY_ON,
};

/** A minute's slack after the reset time the CLI gave. */
const AFTER_RESET_MS = 60_000;
/** When the reset time is unknown, or a resume fails: try again this much later. */
const RETRY_MS = 60 * 60_000;
/** The agent was still busy finishing its turn: look again soon. */
const BUSY_RETRY_MS = 60_000;

export interface LimitPauseDeps {
  tasks: Pick<TaskService, 'get' | 'list' | 'wait' | 'resume'>;
  runner: Pick<AgentRunner, 'deliver' | 'find'>;
  timers: Timers;
  clock: Clock;
  /** The limit no longer holds the workspace: start what queued, deliver what waited. */
  lifted(workspace: WorkspaceId): Promise<void>;
}

export type LimitPause = ReturnType<typeof createLimitPause>;

/**
 * The account's usage limit: agents it stopped wait, nothing new starts in their workspace, and at the reset
 * each one is told to carry on in its own session. Rebuilt from tasks waiting on the limit after a restart.
 */
export function createLimitPause({ tasks, runner, timers, clock, lifted }: LimitPauseDeps) {
  /** Per workspace: each paused agent, when it is to be resumed, and how to cancel that. */
  const paused = new Map<WorkspaceId, Map<AgentId, { wake: Date; cancel: () => void }>>();

  const wakeAt = (until: string | undefined) => new Date(until ? Date.parse(until) + AFTER_RESET_MS : clock.now().getTime() + RETRY_MS);

  const schedule = (workspace: WorkspaceId, agent: AgentId, wake: Date) => {
    const agents = paused.get(workspace) ?? new Map();
    agents.get(agent)?.cancel();
    agents.set(agent, { wake, cancel: timers.at(wake, () => void resume(workspace, agent).catch(() => retry(workspace, agent, RETRY_MS))) });
    paused.set(workspace, agents);
  };

  const retry = (workspace: WorkspaceId, agent: AgentId, ms: number) => schedule(workspace, agent, new Date(clock.now().getTime() + ms));

  const limitTask = async (workspace: WorkspaceId, agent: AgentId): Promise<Task | undefined> => {
    const found = await runner.find(workspace, agent);
    if (!found?.task) return undefined;
    const task = await tasks.get(workspace, found.task);
    return task.status === 'waiting' && task.waitingFor?.kind === 'limit' ? task : undefined;
  };

  async function resume(workspace: WorkspaceId, agent: AgentId) {
    // A closed agent is never resumed: retrying it would hold the workspace forever.
    const found = await runner.find(workspace, agent);
    if (found && !found.closed) {
      const delivery = await runner.deliver(workspace, agent, toldWrapper(carryOnMessage, CARRY_ON));
      if (delivery === 'busy') return retry(workspace, agent, BUSY_RETRY_MS);
      if (delivery === 'failed') return retry(workspace, agent, RETRY_MS);
      const task = await limitTask(workspace, agent);
      if (task) await tasks.resume(workspace, task.id);
    }
    const agents = paused.get(workspace);
    agents?.delete(agent);
    if (!agents || agents.size === 0) {
      paused.delete(workspace);
      await lifted(workspace);
    }
  }

  return {
    /** Until when the limit holds this workspace, if it does. */
    blockedUntil(workspace: WorkspaceId): Date | undefined {
      const agents = paused.get(workspace);
      if (!agents || agents.size === 0) return undefined;
      return new Date(Math.max(...[...agents.values()].map((entry) => entry.wake.getTime())));
    },
    held: (workspace: WorkspaceId) => (paused.get(workspace)?.size ?? 0) > 0,
    /** The limit stopped this agent's turn. Its running task waits; the agent resumes after `until`. */
    async pause(workspace: WorkspaceId, agent: AgentId, until: string | undefined) {
      const found = await runner.find(workspace, agent);
      if (found?.task) {
        const task = await tasks.get(workspace, found.task);
        if (task.status === 'running') await tasks.wait(workspace, task.id, { kind: 'limit', ...(until ? { until } : {}) });
      }
      schedule(workspace, agent, wakeAt(until));
    },
    /** After a restart: every task waiting on the limit gets its resume again. */
    async recover(workspace: WorkspaceId) {
      for (const task of await tasks.list(workspace)) {
        if (task.status !== 'waiting' || task.waitingFor?.kind !== 'limit' || !task.agent) continue;
        schedule(workspace, task.agent, wakeAt(task.waitingFor.until));
      }
    },
    close() {
      for (const agents of paused.values()) for (const { cancel } of agents.values()) cancel();
      paused.clear();
    },
  };
}
