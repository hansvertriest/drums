import type { AgentId, AgentStatus, RoleId, Task, TaskId, TaskPost, TurnOutcome, TurnUsage, WorkspaceId } from '@drums/protocol';
import { createTurns } from '../concurrency/turns.js';
import { ConflictError, InvalidError, NotFoundError } from '../errors.js';
import type { EventBus, Unsubscribe } from '../events/event-bus.js';
import type { PostService } from '../posts/post-service.js';
import type { RoleRegistry } from '../roles/registry.js';
import type { AgentRunner } from './agent-runner.js';
import { formatBriefing } from './briefing.js';
import type { DecideRequest, Decisions } from './decisions.js';
import { createInbox } from './inbox.js';
import { nextToStart } from './scheduler.js';
import { taskBoard } from './task-board.js';
import { taskAnswer, taskOpening, taskUpdate } from './task-messages.js';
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
  decisions: Decisions;
  /** How many tasks may run at once per workspace. */
  maxParallel: number;
  /** The context size, in tokens, past which an orchestrating agent's session starts fresh after its turn. */
  rolloverTokens: number;
}

/** About how big the context was in a turn: the tokens each model call read, on average over its calls. */
export const contextSize = (usage: TurnUsage) => (usage.inputTokens + usage.cacheReadTokens + usage.cacheCreationTokens) / Math.max(1, usage.numTurns);

export type Orchestrator = ReturnType<typeof createOrchestrator>;

/**
 * Delegation: an agent hands a task to a fresh sub-agent and hears back when it is done, failed or has a
 * question. Tasks queue for a free slot. It drives agents only through `AgentRunner`, and learns what they
 * do only from events.
 */
export function createOrchestrator({ tasks, runner, posts, roles, events, decisions, maxParallel, rolloverTokens }: OrchestratorDeps) {
  const inbox = createInbox(runner);
  /** Events of one workspace are handled one at a time, in order. */
  const inTurn = createTurns();
  const key = (workspace: WorkspaceId, agent: AgentId) => `${workspace}/${agent}`;
  /** Only while the server runs: what each task agent reported, its last words, how its last turn ended, and who asked a question. */
  const reports = new Map<string, string>();
  const lastText = new Map<string, string>();
  const lastError = new Map<string, string>();
  const lastOutcome = new Map<string, TurnOutcome>();
  const asking = new Set<string>();
  /** Orchestrating agents whose context grew too big: their session starts fresh once their turn is over. */
  const rollover = new Set<string>();
  const orchestrates = (role: RoleId) => roles.has(role) && roles.get(role).orchestrates === true;
  const limits = { maxParallel, exclusive: (role: RoleId) => roles.has(role) && roles.get(role).needsRepo === true };

  const forget = (k: string) => {
    for (const map of [reports, lastText, lastError, lastOutcome]) map.delete(k);
    asking.delete(k);
  };

  const log = (workspace: WorkspaceId, agent: AgentId, task: Task, event: TaskPost['event'], text?: string) =>
    posts.add(workspace, agent, { kind: 'task', task: task.id, event, title: task.title, role: task.role, ...(text ? { text } : {}) });

  /** Tell the delegating agent: a line in its thread, and the update in its inbox. */
  const tell = async (workspace: WorkspaceId, task: Task, event: TaskPost['event'], text?: string) => {
    await log(workspace, task.by, task, event, text);
    await inbox.add(workspace, task.by, taskUpdate(task, text));
  };

  const start = async (workspace: WorkspaceId, task: Task) => {
    try {
      const caller = await runner.find(workspace, task.by);
      const opening = { post: { kind: 'task' as const, task: task.id, event: 'received' as const, title: task.title, role: task.role, text: task.instruction }, text: taskOpening(task, caller?.name ?? 'the agent that delegated it') };
      const agent = await runner.startForTask(workspace, task.role, opening, { task: task.id, parent: task.by });
      await tasks.assign(workspace, task.id, agent.id);
    } catch (error) {
      await tell(workspace, await tasks.cancel(workspace, task.id), 'cancelled', `It could not start: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const schedule = async (workspace: WorkspaceId) => {
    const all = await tasks.list(workspace);
    for (const id of nextToStart(all, limits)) await start(workspace, all.find((task) => task.id === id)!);
  };

  /** A task agent's turn really ended. `review`: it finished, unless it waits on a question or on subtasks. `idle`: it failed, or was stopped. */
  const settle = async (workspace: WorkspaceId, agent: AgentId, status: AgentStatus) => {
    const found = await runner.find(workspace, agent);
    if (!found?.task || found.closed) return false;
    const task = await tasks.get(workspace, found.task);
    if (task.status !== 'running') return false;
    const k = key(workspace, agent);
    if (status === 'review') {
      if ((await tasks.list(workspace)).some((other) => other.parent === task.id && !isFinal(other.status))) return false;
      const result = reports.get(k) ?? `${lastText.get(k) ?? 'It said nothing.'}\n\n(no report)`;
      forget(k);
      const done = await tasks.finish(workspace, task.id, result);
      await runner.close(workspace, agent);
      await tell(workspace, done, 'done', result);
      return true;
    }
    if (status === 'idle' && lastOutcome.get(k) === 'error') {
      reports.delete(k);
      const failure = lastError.get(k) ?? 'The turn failed.';
      await tell(workspace, await tasks.fail(workspace, task.id, failure), 'failed', failure);
    }
    return false;
  };

  const onStatus = async (workspace: WorkspaceId, agent: AgentId, status: AgentStatus) => {
    if (status !== 'review' && status !== 'idle') return;
    try {
      if (await settle(workspace, agent, status)) return;
      if (rollover.delete(key(workspace, agent))) await runner.resetSession(workspace, agent);
      await inbox.flush(workspace, agent);
    } catch (error) {
      await runner.reportError(workspace, agent, `Could not settle its task: ${error instanceof Error ? error.message : String(error)}`).catch(() => undefined);
    }
  };

  /** The names of the agents working on these tasks, as the agents know each other. */
  const namesOf = async (workspace: WorkspaceId, all: readonly Task[]) => {
    const names = new Map<string, string>();
    for (const id of new Set(all.flatMap((task) => (task.agent ? [task.agent] : [])))) names.set(id, (await runner.find(workspace, id))?.name ?? id);
    return (id: AgentId) => names.get(id) ?? id;
  };

  /** A task the caller may act on: one it delegated. */
  const own = async (workspace: WorkspaceId, by: AgentId, id: TaskId) => {
    const task = await tasks.get(workspace, id);
    if (task.by !== by) throw new ConflictError(`Task ${id} was delegated by another agent.`);
    return task;
  };

  const subscriptions: Unsubscribe[] = [
    events.on('agent.step', ({ workspace, step }) => {
      if (step.kind === 'text') lastText.set(key(workspace, step.agent), step.text);
      if (step.kind === 'error') lastError.set(key(workspace, step.agent), step.text);
    }),
    events.on('agent.turn', ({ workspace, turn }) => {
      lastOutcome.set(key(workspace, turn.agent), turn.outcome);
      if (turn.usage && orchestrates(turn.role) && contextSize(turn.usage) > rolloverTokens) rollover.add(key(workspace, turn.agent));
    }),
    events.on('agent.status', ({ workspace, agent, status }) => void inTurn(workspace, () => onStatus(workspace, agent, status))),
    events.on('task.changed', ({ workspace }) => void inTurn(workspace, () => schedule(workspace).catch(() => undefined))),
  ];

  return {
    /** Queues the task; it starts on a fresh agent as soon as a slot is free. The caller hears back through its inbox. */
    async delegate(workspace: WorkspaceId, by: AgentId, { role, title, instruction }: DelegateRequest): Promise<Task> {
      if (!roles.has(role)) throw new InvalidError(`Unknown role: ${role}.`);
      const caller = await runner.find(workspace, by);
      if (!caller) throw new NotFoundError(`No agent ${by} in this workspace.`);
      const task = await tasks.create(workspace, { by, role, title, instruction, parent: caller.task });
      await log(workspace, by, task, 'delegated', instruction);
      return task;
    },
    /** Recorded now, acted on when the agent's turn really ends. */
    async report(workspace: WorkspaceId, agent: AgentId, summary: string): Promise<void> {
      const found = await runner.find(workspace, agent);
      if (!found?.task) throw new ConflictError('You are not working on a delegated task, so there is nothing to report back on.');
      reports.set(key(workspace, agent), summary);
    },
    /**
     * A task agent asked a question: it goes to the agent that delegated the task, not to the user.
     * False if the agent has no task, and the question is the user's.
     */
    async question(workspace: WorkspaceId, agent: AgentId, text: string): Promise<boolean> {
      const found = await runner.find(workspace, agent);
      if (!found?.task) return false;
      const task = await tasks.get(workspace, found.task);
      if (task.status !== 'running') return false;
      asking.add(key(workspace, agent));
      await tell(workspace, await tasks.wait(workspace, task.id), 'waiting', text);
      return true;
    },
    /** The answer to a waiting task's question. It reaches the sub-agent as soon as its turn is over. */
    async answer(workspace: WorkspaceId, by: AgentId, id: TaskId, text: string): Promise<Task> {
      const task = await own(workspace, by, id);
      if (task.status !== 'waiting' || !task.agent) throw new ConflictError(`Task ${id} is ${task.status}, not waiting for an answer.`);
      const caller = await runner.find(workspace, by);
      asking.delete(key(workspace, task.agent));
      const resumed = await tasks.resume(workspace, id);
      await inbox.add(workspace, task.agent, taskAnswer(task, caller?.name ?? 'The agent that delegated it', text));
      return resumed;
    },
    /** A failed task again, on a fresh agent, as a new task that says which one it retries. */
    async retry(workspace: WorkspaceId, by: AgentId, id: TaskId, instruction?: string): Promise<Task> {
      const failed = await own(workspace, by, id);
      if (failed.status !== 'failed') throw new ConflictError(`Task ${id} is ${failed.status}: only a failed task can be retried.`);
      const task = await tasks.create(workspace, { by, role: failed.role, title: failed.title, instruction: instruction ?? failed.instruction, parent: failed.parent, retryOf: failed.id });
      await log(workspace, by, task, 'retried', instruction);
      return task;
    },
    /** Stops the task, its agent, and every open task under it. */
    async cancel(workspace: WorkspaceId, by: AgentId, id: TaskId): Promise<Task[]> {
      const root = await own(workspace, by, id);
      if (isFinal(root.status)) throw new ConflictError(`Task ${id} is already ${root.status}.`);
      const all = await tasks.list(workspace);
      const under = (task: Task): Task[] => [task, ...all.filter((t) => t.parent === task.id).flatMap(under)];
      const cancelled: Task[] = [];
      for (const task of under(root).filter((t) => !isFinal(t.status))) {
        if (task.agent) {
          forget(key(workspace, task.agent));
          const agent = await runner.find(workspace, task.agent);
          if (agent && !agent.closed) await runner.close(workspace, task.agent);
        }
        const done = await tasks.cancel(workspace, task.id);
        await log(workspace, task.by, done, 'cancelled');
        cancelled.push(done);
      }
      return cancelled;
    },
    /** The board as the orchestrator reads it, with the names agents know each other by. */
    async board(workspace: WorkspaceId) {
      const all = await tasks.list(workspace);
      return taskBoard(all, await namesOf(workspace, all));
    },
    decide: (workspace: WorkspaceId, agent: AgentId, request: DecideRequest) => decisions.decide(workspace, agent, request),
    /** For an orchestrating agent whose session starts fresh: the board and its recent decisions. Empty for any other agent. */
    async briefing(workspace: WorkspaceId, agent: AgentId): Promise<string> {
      const found = await runner.find(workspace, agent);
      if (!found || !orchestrates(found.role)) return '';
      const [all, logged] = await Promise.all([tasks.list(workspace), decisions.list(workspace)]);
      return formatBriefing(all, logged, await namesOf(workspace, all));
    },
    /** For the end-of-turn check: a task agent that reported, or asked and waits for the answer, owes nothing. */
    owesReport: (workspace: WorkspaceId, agent: AgentId) => !reports.has(key(workspace, agent)) && !asking.has(key(workspace, agent)),
    /** Updates still waiting for an agent that runs. */
    pendingFor: inbox.pendingFor,
    close() {
      for (const unsubscribe of subscriptions) unsubscribe();
    },
  };
}
