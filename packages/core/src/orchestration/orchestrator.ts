import type { AgentId, AgentStatus, RoleId, Task, TurnOutcome, WorkspaceId } from '@drums/protocol';
import { createTurns } from '../concurrency/turns.js';
import { ConflictError, InvalidError, NotFoundError } from '../errors.js';
import type { EventBus, Unsubscribe } from '../events/event-bus.js';
import type { PostService } from '../posts/post-service.js';
import type { RoleRegistry } from '../roles/registry.js';
import type { AgentRunner } from './agent-runner.js';
import { createInbox } from './inbox.js';
import { taskOpening, taskUpdate } from './task-messages.js';
import type { TaskService } from './task-service.js';
import { isFinal } from './task-transitions.js';

export interface DelegateRequest {
  role: RoleId;
  title: string;
  instruction: string;
}

export interface OrchestratorDeps {
  tasks: TaskService;
  runner: AgentRunner;
  posts: Pick<PostService, 'add'>;
  roles: RoleRegistry;
  events: EventBus;
}

export type Orchestrator = ReturnType<typeof createOrchestrator>;

/**
 * Delegation: an agent hands a task to a fresh sub-agent, and hears back when it is done or failed.
 * It drives agents only through `AgentRunner`, and learns what they do only from events.
 */
export function createOrchestrator({ tasks, runner, posts, roles, events }: OrchestratorDeps) {
  const inbox = createInbox(runner);
  /** Events of one workspace are handled one at a time, in order. */
  const inTurn = createTurns();
  const key = (workspace: WorkspaceId, agent: AgentId) => `${workspace}/${agent}`;
  /** What each task agent reported this task, its last words and how its last turn ended. Only while the server runs. */
  const reports = new Map<string, string>();
  const lastText = new Map<string, string>();
  const lastError = new Map<string, string>();
  const lastOutcome = new Map<string, TurnOutcome>();

  const log = (workspace: WorkspaceId, agent: AgentId, task: Task, event: 'delegated' | 'done' | 'failed' | 'cancelled', text?: string) =>
    posts.add(workspace, agent, { kind: 'task', task: task.id, event, title: task.title, role: task.role, ...(text ? { text } : {}) });

  /** The task is over: say so in the delegating agent's thread, and wake it with the update. */
  const report = async (workspace: WorkspaceId, task: Task) => {
    const event = task.status === 'done' ? 'done' : task.status === 'failed' ? 'failed' : 'cancelled';
    await log(workspace, task.by, task, event, task.result ?? task.failure);
    await inbox.add(workspace, task.by, taskUpdate(task));
  };

  /** A task agent's turn really ended. `review`: it finished, unless subtasks it started are still open. `idle`: it failed, or was stopped. */
  const settle = async (workspace: WorkspaceId, agent: AgentId, status: AgentStatus) => {
    const found = await runner.find(workspace, agent);
    if (!found?.task || found.closed) return false;
    const task = await tasks.get(workspace, found.task);
    if (task.status !== 'running') return false;
    const k = key(workspace, agent);
    if (status === 'review') {
      const open = (await tasks.list(workspace)).some((other) => other.parent === task.id && !isFinal(other.status));
      if (open) return false;
      const result = reports.get(k) ?? `${lastText.get(k) ?? 'It said nothing.'}\n\n(no report)`;
      forget(k);
      await report(workspace, await tasks.finish(workspace, task.id, result));
      await runner.close(workspace, agent);
      return true;
    }
    if (status === 'idle' && lastOutcome.get(k) === 'error') {
      const failure = lastError.get(k) ?? 'The turn failed.';
      reports.delete(k);
      await report(workspace, await tasks.fail(workspace, task.id, failure));
    }
    return false;
  };

  const forget = (k: string) => {
    reports.delete(k);
    lastText.delete(k);
    lastError.delete(k);
    lastOutcome.delete(k);
  };

  const onStatus = async (workspace: WorkspaceId, agent: AgentId, status: AgentStatus) => {
    if (status !== 'review' && status !== 'idle') return;
    try {
      if (await settle(workspace, agent, status)) return;
      await inbox.flush(workspace, agent);
    } catch (error) {
      await runner.reportError(workspace, agent, `Could not settle its task: ${error instanceof Error ? error.message : String(error)}`).catch(() => undefined);
    }
  };

  const subscriptions: Unsubscribe[] = [
    events.on('agent.step', ({ workspace, step }) => {
      if (step.kind === 'text') lastText.set(key(workspace, step.agent), step.text);
      if (step.kind === 'error') lastError.set(key(workspace, step.agent), step.text);
    }),
    events.on('agent.turn', ({ workspace, turn }) => void lastOutcome.set(key(workspace, turn.agent), turn.outcome)),
    events.on('agent.status', ({ workspace, agent, status }) => void inTurn(workspace, () => onStatus(workspace, agent, status))),
  ];

  return {
    /** Creates the task and starts a fresh agent on it. The calling agent hears back through its inbox. */
    async delegate(workspace: WorkspaceId, by: AgentId, { role, title, instruction }: DelegateRequest): Promise<Task> {
      if (!roles.has(role)) throw new InvalidError(`Unknown role: ${role}.`);
      const caller = await runner.find(workspace, by);
      if (!caller) throw new NotFoundError(`No agent ${by} in this workspace.`);
      const task = await tasks.create(workspace, { by, role, title, instruction, parent: caller.task });
      await log(workspace, by, task, 'delegated', instruction);
      try {
        const opening = { post: { kind: 'task' as const, task: task.id, event: 'received' as const, title, role, text: instruction }, text: taskOpening(task, caller.name) };
        const agent = await runner.startForTask(workspace, role, opening, { task: task.id, parent: by });
        return await tasks.assign(workspace, task.id, agent.id);
      } catch (error) {
        await log(workspace, by, await tasks.cancel(workspace, task.id), 'cancelled', error instanceof Error ? error.message : String(error));
        throw error;
      }
    },
    /** Recorded now, acted on when the agent's turn really ends. */
    async report(workspace: WorkspaceId, agent: AgentId, summary: string): Promise<void> {
      const found = await runner.find(workspace, agent);
      if (!found?.task) throw new ConflictError('You are not working on a delegated task, so there is nothing to report back on.');
      reports.set(key(workspace, agent), summary);
    },
    hasReported: (workspace: WorkspaceId, agent: AgentId) => reports.has(key(workspace, agent)),
    /** Updates still waiting for an agent that runs. */
    pendingFor: inbox.pendingFor,
    close() {
      for (const unsubscribe of subscriptions) unsubscribe();
    },
  };
}
