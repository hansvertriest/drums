import type { Retrospective, TaskKind, TaskSize, TaskUsage } from '@drums/protocol';
import type { AgentId, AgentStatus, PermissionDecision, PermissionRequest, RoleId, Task, TaskId, TaskPost, TurnOutcome, TurnUsage, WorkspaceId } from '@drums/protocol';
import { createTurns } from '../concurrency/turns.js';
import { ConflictError, InvalidError, NotFoundError } from '../errors.js';
import type { EventBus, Unsubscribe } from '../events/event-bus.js';
import type { PostService } from '../posts/post-service.js';
import type { RoleRegistry } from '../roles/registry.js';
import type { AgentRunner } from './agent-runner.js';
import { formatBriefing } from './briefing.js';
import type { DecideRequest, Decisions } from './decisions.js';
import { strategyBlock, strategyChangedMessage, type PinnedStrategy } from './effective-settings.js';
import { toldWrapper } from '../told/told.js';
import { STOP_AFTER_RESULT, type Guards } from './guard-service.js';
import { createLimitPause } from './limit-pause.js';
import type { Clock } from '../ports/clock.js';
import type { Timers } from '../ports/timers.js';
import { createInbox } from './inbox.js';
import { nextToStart } from './scheduler.js';
import { taskBoard } from './task-board.js';
import { designLines, gateAnswer, planText, retroRequest, taskAnswer, taskOpening, taskTold, taskUpdate, TURN_LIMIT, WRAP_UP, type DesignPending } from './task-messages.js';
import type { TaskService } from './task-service.js';
import { isFinal } from './task-transitions.js';

export interface DelegateRequest {
  role: RoleId;
  title: string;
  instruction: string;
  /** How big it may grow. The workspace's default if not given. */
  size?: TaskSize | undefined;
  /** What kind of work it is. The role's default if not given. */
  kind?: TaskKind | undefined;
}

/** The model calls a turn may make at each size. */
export type Ceilings = Record<TaskSize, number>;

/** The calls the one wrap-up turn of a task at its size may make. */
export const WRAP_UP_CALLS = 5;

export interface OrchestratorDeps {
  tasks: TaskService;
  runner: AgentRunner;
  posts: Pick<PostService, 'add'>;
  roles: RoleRegistry;
  events: EventBus;
  decisions: Decisions;
  guards: Guards;
  timers: Timers;
  clock: Clock;
  /** Every workspace, for rebuilding timed resumes after a restart. */
  workspaceIds(): Promise<WorkspaceId[]>;
  /** How many tasks may run at once per workspace. */
  maxParallel: number;
  ceilings: Ceilings;
  /** A job's retrospective data, from tracking. */
  retrospective(workspace: WorkspaceId): Promise<Retrospective>;
  /** Marks the job finished. */
  markFinished(workspace: WorkspaceId): Promise<void>;
  /** The strategy version a workspace runs, if any. */
  strategyOf(workspace: WorkspaceId): Promise<PinnedStrategy | undefined>;
  /** What each task cost, from tracking: nothing is computed twice. */
  taskUsage(workspace: WorkspaceId): Promise<TaskUsage[]>;
  /** The context size, in tokens, past which an orchestrating agent's session starts fresh after its turn. */
  rolloverTokens: number;
  /** The design files drums keeps for the workspace's repos (spec §7). */
  designs: {
    /** Each repo with a design file, by its ids not built yet. */
    pending(workspace: WorkspaceId): Promise<DesignPending[]>;
    /** The title of the question artifact the latest design-writing agent posted, if any. */
    questions(workspace: WorkspaceId): Promise<string | undefined>;
    /** Removes them all (Q11). */
    remove(workspace: WorkspaceId): Promise<void>;
  };
}

/** What finish_job answers: the retrospective data, and what the design still planned or differed in when it was removed. */
export interface FinishedJob {
  retrospective: Retrospective;
  /** Repos whose removed design had ids still planned or differing, or couldn't be read (`error`). */
  unbuilt: Array<Omit<DesignPending, 'path'>>;
}

/** About how big the context was in a turn: the tokens each model call read, on average over its calls. */
export const contextSize = (usage: TurnUsage) => (usage.inputTokens + usage.cacheReadTokens + usage.cacheCreationTokens) / Math.max(1, usage.numTurns);

export type Orchestrator = ReturnType<typeof createOrchestrator>;

/**
 * Delegation: an agent hands a task to a fresh sub-agent and hears back when it is done, failed or has a
 * question. Tasks queue for a free slot. It drives agents only through `AgentRunner`, and learns what they
 * do only from events.
 */
export function createOrchestrator({ tasks, runner, posts, roles, events, decisions, guards, timers, clock, workspaceIds, maxParallel, ceilings, taskUsage, strategyOf, retrospective, markFinished, rolloverTokens, designs }: OrchestratorDeps) {
  const limitPause = createLimitPause({
    tasks,
    runner,
    timers,
    clock,
    lifted: (workspace) =>
      inTurn(workspace, async () => {
        await schedule(workspace);
        await inbox.flushWorkspace(workspace);
      }),
  });
  const inbox = createInbox(runner, limitPause.held);
  /** Events of one workspace are handled one at a time, in order. */
  const inTurn = createTurns();
  const key = (workspace: WorkspaceId, agent: AgentId) => `${workspace}/${agent}`;
  /** Only while the server runs: what each task agent reported, its last words, how its last turn ended, and who asked a question. */
  const reports = new Map<string, string>();
  const lastText = new Map<string, string>();
  const lastError = new Map<string, string>();
  const lastUntil = new Map<string, string | undefined>();
  const lastOutcome = new Map<string, TurnOutcome>();
  const asking = new Set<string>();
  /** Task agents in their wrap-up turn, after reaching their task's size. */
  const wrapping = new Set<string>();
  /** Orchestrating agents whose context grew too big: their session starts fresh once their turn is over. */
  const rollover = new Set<string>();
  const orchestrates = (role: RoleId) => roles.has(role) && roles.get(role).orchestrates === true;
  const talksToUser = (role: RoleId) => roles.has(role) && roles.get(role).talksToUser === true;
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
    const usage = (await taskUsage(workspace).catch(() => [])).find((entry) => entry.task === task.id);
    // Autonomy 1: a finished task holds the workspace until the user has heard about it.
    const stop = (event === 'done' || event === 'failed') && (await guards.afterResult(workspace));
    const body = stop ? `${text ? `${text}\n\n` : ''}${STOP_AFTER_RESULT}` : text;
    await inbox.add(workspace, task.by, taskTold('message:drums-task-update', taskUpdate(task, body, usage)));
  };

  const start = async (workspace: WorkspaceId, task: Task) => {
    // A build queued before the design changed waits for the plan that approves it, as a new delegation would (Q3).
    const refused = await guards.designRefusal(workspace, task.by, task.role).catch(() => undefined);
    if (refused) return tell(workspace, await tasks.fail(workspace, task.id, refused), 'failed', refused);
    try {
      const caller = await runner.find(workspace, task.by);
      const opening = { post: { kind: 'task' as const, task: task.id, event: 'received' as const, title: task.title, role: task.role, text: task.instruction }, text: taskTold('message:drums-task', taskOpening(task, caller?.name ?? 'the agent that delegated it')) };
      const agent = await runner.startForTask(workspace, task.role, opening, { task: task.id, parent: task.by, maxCalls: ceilings[task.size ?? 'M'] });
      await tasks.assign(workspace, task.id, agent.id);
    } catch (error) {
      await tell(workspace, await tasks.cancel(workspace, task.id), 'cancelled', `It could not start: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const schedule = async (workspace: WorkspaceId) => {
    const all = await tasks.list(workspace);
    const blocked = { blockedUntil: limitPause.blockedUntil(workspace), now: clock.now() };
    const parallel = (await guards.settings(workspace).catch(() => undefined))?.maxParallel ?? maxParallel;
    for (const id of nextToStart(all, { ...limits, ...blocked, maxParallel: parallel })) await start(workspace, all.find((task) => task.id === id)!);
  };

  /** A task agent's turn really ended. `review`: it finished, unless it waits on a question or on subtasks. `idle`: it failed, or was stopped. */
  const settle = async (workspace: WorkspaceId, agent: AgentId, status: AgentStatus) => {
    const found = await runner.find(workspace, agent);
    if (!found?.task || found.closed) return false;
    const task = await tasks.get(workspace, found.task);
    if (task.status !== 'running') return false;
    const k = key(workspace, agent);
    // A message the user sent while it ran goes first, in this session: the task settles when that turn is over (spec §5.2).
    if ((status === 'review' || lastOutcome.get(k) === 'ceiling') && runner.busy(workspace, agent)) return false;
    // The wrap-up waited in the inbox for a turn that claimed the agent first: it goes now, and settles the task after.
    if (wrapping.has(k) && inbox.pendingFor(workspace, agent).includes(WRAP_UP)) return false;
    if (status === 'review') {
      if ((await tasks.list(workspace)).some((other) => other.parent === task.id && !isFinal(other.status))) return false;
      const result = reports.get(k) ?? `${lastText.get(k) ?? 'It said nothing.'}\n\n(no report)`;
      const partial = wrapping.delete(k);
      forget(k);
      const done = await tasks.finish(workspace, task.id, result, partial);
      inbox.forget(workspace, agent);
      await runner.close(workspace, agent);
      await tell(workspace, done, 'done', result);
      return true;
    }
    if (status === 'idle' && lastOutcome.get(k) === 'ceiling' && talksToUser(found.role)) {
      // A role that talks to the user has no size to reach: its turn ends, and it checks in with them. Its review goes on.
      const turnLimit = taskTold('message:task-turn-limit', TURN_LIMIT);
      if ((await runner.deliver(workspace, agent, turnLimit)) === 'busy') await inbox.add(workspace, agent, turnLimit);
      return true;
    }
    if (status === 'idle' && lastOutcome.get(k) === 'ceiling') {
      // First time: one short turn to commit and report. If that hits its ceiling too, it ends with what there is.
      if (!wrapping.has(k)) {
        wrapping.add(k);
        await runner.limitCalls(workspace, agent, WRAP_UP_CALLS);
        // Something claimed it meanwhile: the wrap-up follows that turn.
        const wrapUp = taskTold('message:task-wrap-up', WRAP_UP);
        if ((await runner.deliver(workspace, agent, wrapUp)) === 'busy') await inbox.add(workspace, agent, wrapUp);
        return true;
      }
      wrapping.delete(k);
      const result = reports.get(k) ?? `${lastText.get(k) ?? 'It said nothing.'}\n\n(stopped at its size)`;
      forget(k);
      const done = await tasks.finish(workspace, task.id, result, true);
      inbox.forget(workspace, agent);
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
      if (status === 'idle' && lastOutcome.get(key(workspace, agent)) === 'limited' && (await pausesOnLimit(workspace, agent))) {
        return await limitPause.pause(workspace, agent, lastUntil.get(key(workspace, agent)));
      }
      if (await settle(workspace, agent, status)) return;
      if (rollover.delete(key(workspace, agent))) await runner.resetSession(workspace, agent);
      await inbox.flush(workspace, agent);
    } catch (error) {
      await runner.reportError(workspace, agent, `Could not settle its task: ${error instanceof Error ? error.message : String(error)}`).catch(() => undefined);
    }
  };

  /**
   * Task agents and the orchestrator wait out the limit and carry on; an agent in a peer workspace waits for you.
   * So does a reopened agent, whose task is over: it closes when its turn ends, and nothing may wait to resume it.
   */
  const pausesOnLimit = async (workspace: WorkspaceId, agent: AgentId) => {
    const found = await runner.find(workspace, agent);
    if (!found || found.reopened) return false;
    if (orchestrates(found.role)) return true;
    if (found.task === undefined) return false;
    return !isFinal((await tasks.get(workspace, found.task)).status);
  };

  /** The names of the agents working on these tasks, as the agents know each other. */
  const namesOf = async (workspace: WorkspaceId, all: readonly Task[]) => {
    const names = new Map<string, string>();
    for (const id of new Set(all.flatMap((task) => (task.agent ? [task.agent] : [])))) names.set(id, (await runner.find(workspace, id))?.name ?? id);
    return (id: AgentId) => names.get(id) ?? id;
  };

  /**
   * Which running tasks wait on the user: their agent talks to the user and needs input. Read from the agent
   * records, so it holds after a restart and clears when the agent is stopped or answered.
   */
  const waitsOnUser = async (workspace: WorkspaceId, all: readonly Task[]) => {
    const waiting = new Set<string>();
    for (const task of all) {
      if (task.status !== 'running' || !task.agent) continue;
      const agent = await runner.find(workspace, task.agent);
      if (agent && talksToUser(agent.role) && agent.status === 'input') waiting.add(task.id);
    }
    return (task: Task) => waiting.has(task.id);
  };

  /** Creates the task and logs it in the caller's thread; the scheduler starts it. */
  const queue = async (workspace: WorkspaceId, by: AgentId, { role, title, instruction, size, kind }: DelegateRequest, plan?: string) => {
    const caller = await runner.find(workspace, by);
    if (!caller) throw new NotFoundError(`No agent ${by} in this workspace.`);
    const [settings, strategy] = await Promise.all([guards.settings(workspace), strategyOf(workspace)]);
    const pinned = strategy ? { strategy: { id: strategy.id, version: strategy.version } } : {};
    const task = await tasks.create(workspace, { by, role, title, instruction, parent: caller.task, plan, size: size ?? settings.taskSize, kind: kind ?? roles.get(role).defaultTaskKind ?? 'build', ...pinned });
    await log(workspace, by, task, 'delegated', instruction);
    return task;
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
      if (turn.outcome === 'limited') lastUntil.set(key(workspace, turn.agent), turn.until);
      void inTurn(workspace, async () => guards.afterTurn(workspace, await tasks.list(workspace))).catch(() => undefined);
      if (turn.usage && orchestrates(turn.role) && contextSize(turn.usage) > rolloverTokens) rollover.add(key(workspace, turn.agent));
    }),
    events.on('agent.status', ({ workspace, agent, status }) => void inTurn(workspace, () => onStatus(workspace, agent, status))),
    events.on('task.changed', ({ workspace }) => void inTurn(workspace, () => schedule(workspace).catch(() => undefined))),
  ];

  return {
    /**
     * Queues the task; it starts on a fresh agent as soon as a slot is free. The caller hears back through its inbox.
     * Undefined when the user must OK this delegation first: the task is created once they do.
     */
    async delegate(workspace: WorkspaceId, by: AgentId, request: DelegateRequest): Promise<Task | undefined> {
      if (!roles.has(request.role)) throw new InvalidError(`Unknown role: ${request.role}.`);
      const { gate, plan } = await guards.beforeDelegate(workspace, by, request.role, await tasks.list(workspace));
      if (!gate) return queue(workspace, by, request, plan);
      const gateRow = { kind: 'delegate' as const, role: request.role, title: request.title };
      await runner.addGate(workspace, by, { title: `Delegate to ${roles.get(request.role).name}: ${request.title}`, detail: request.instruction, gate: gateRow });
      return undefined;
    },
    /** Asks the user to approve a plan; delegating waits for it where the autonomy level says so. */
    async proposePlan(workspace: WorkspaceId, by: AgentId, steps: ReadonlyArray<{ title: string; role: RoleId }>): Promise<void> {
      const unknown = steps.find((step) => !roles.has(step.role) || roles.get(step.role).orchestrates);
      if (unknown) throw new InvalidError(`Unknown role: ${unknown.role}.`);
      const design = await designs.pending(workspace).catch(() => []);
      const questions = design.length > 0 ? await designs.questions(workspace).catch(() => undefined) : undefined;
      await runner.addGate(workspace, by, { title: 'Approve the plan', detail: planText(steps, (role) => roles.get(role).name, design, questions), gate: { kind: 'plan', steps: steps.map(({ title, role }) => ({ title, role })) } });
    },
    /** The user answered a gate row: the agent hears it, and an approved delegation is queued. */
    async gateAnswered(workspace: WorkspaceId, row: PermissionRequest, decision: PermissionDecision): Promise<void> {
      let task: Task | undefined;
      if (row.gate?.kind === 'delegate' && decision === 'allow') {
        const plan = await guards.approvedPlanOf(workspace, row.agent);
        task = await queue(workspace, row.agent, { role: row.gate.role, title: row.gate.title, instruction: row.detail }, plan);
      }
      await inbox.add(workspace, row.agent, taskTold('message:drums-gate', gateAnswer(row, decision, task)));
    },
    /** The user sent a message here. */
    userSpoke: async (workspace: WorkspaceId) => guards.userSpoke(workspace, await tasks.list(workspace)),
    /** Recorded now, acted on when the agent's turn really ends. */
    async report(workspace: WorkspaceId, agent: AgentId, summary: string): Promise<void> {
      const found = await runner.find(workspace, agent);
      if (!found?.task) throw new ConflictError('You are not working on a delegated task, so there is nothing to report back on.');
      if (found.reopened || isFinal((await tasks.get(workspace, found.task)).status)) throw new ConflictError('Your task is over: answer the user directly.');
      reports.set(key(workspace, agent), summary);
    },
    /**
     * A task agent asked a question: it goes to the agent that delegated the task, not to the user.
     * False if the agent has no task, and the question is the user's. Also false for a role that talks to
     * the user: it waits on them, its task stays running, and it owes no report until they answer.
     */
    async question(workspace: WorkspaceId, agent: AgentId, text: string): Promise<boolean> {
      const found = await runner.find(workspace, agent);
      if (!found?.task) return false;
      const task = await tasks.get(workspace, found.task);
      if (task.status !== 'running') return false;
      if (talksToUser(found.role)) return false;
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
      await inbox.add(workspace, task.agent, taskTold('message:drums-task-answer', taskAnswer(task, caller?.name ?? 'The agent that delegated it', text)));
      return resumed;
    },
    /** A failed task again, on a fresh agent, as a new task that says which one it retries. */
    async retry(workspace: WorkspaceId, by: AgentId, id: TaskId, instruction?: string): Promise<Task> {
      const failed = await own(workspace, by, id);
      if (failed.status !== 'failed') throw new ConflictError(`Task ${id} is ${failed.status}: only a failed task can be retried.`);
      await guards.beforeRetry(workspace, by, await tasks.list(workspace), id, failed.role);
      // It falls under the plan approved now, which may be newer than the one the failed task ran under.
      const plan = (await guards.approvedPlanOf(workspace, by)) ?? failed.plan;
      const task = await tasks.create(workspace, { by, role: failed.role, title: failed.title, instruction: instruction ?? failed.instruction, parent: failed.parent, retryOf: failed.id, plan, size: failed.size, kind: failed.kind });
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
      return taskBoard(all, await namesOf(workspace, all), await taskUsage(workspace), await waitsOnUser(workspace, all));
    },
    decide: (workspace: WorkspaceId, agent: AgentId, request: DecideRequest) => decisions.decide(workspace, agent, request),
    /** For an orchestrating agent whose session starts fresh: the board and its recent decisions. Empty for any other agent. */
    async briefing(workspace: WorkspaceId, agent: AgentId): Promise<string> {
      const found = await runner.find(workspace, agent);
      if (!found || !orchestrates(found.role)) return '';
      const [all, logged] = await Promise.all([tasks.list(workspace), decisions.list(workspace)]);
      return formatBriefing(all, logged, await namesOf(workspace, all), await waitsOnUser(workspace, all));
    },
    /** For the orchestrating agent's prompt: the strategy its workspace runs. Empty for any other agent, or without one. */
    async strategyPrompt(workspace: WorkspaceId, agent: AgentId): Promise<string> {
      const found = await runner.find(workspace, agent);
      const strategy = found && orchestrates(found.role) ? await strategyOf(workspace) : undefined;
      return strategy ? strategyBlock(strategy, await guards.settings(workspace)) : '';
    },
    /**
     * The orchestrator says the job is done. Refused while any task is open. The design files go (Q11): the tags
     * are the model from then on. What was still planned or differs, or a design that
     * couldn't be read, doesn't stop it (D6), but the note and the answer say so.
     */
    async finishJob(workspace: WorkspaceId, by: AgentId, summary: string): Promise<FinishedJob> {
      const open = (await tasks.list(workspace)).filter((task) => !isFinal(task.status));
      if (open.length > 0) throw new ConflictError(`Tasks are still open (${open.map((task) => `${task.id} ${task.status}`).join(', ')}). Finish or cancel them first.`);
      const unbuilt = (await designs.pending(workspace).catch(() => [])).filter(({ planned, differs, error }) => error !== undefined || planned.length + differs.length > 0);
      await designs.remove(workspace);
      const left = unbuilt.length > 0 ? `\n\nStill planned, differing or unreadable when the design was removed:\n${designLines(unbuilt).join('\n')}` : '';
      await posts.add(workspace, by, { kind: 'note', title: 'Job finished', message: `${summary}${left}` });
      await markFinished(workspace);
      // The files are gone, so their paths are left out.
      return { retrospective: await retrospective(workspace), unbuilt: unbuilt.map(({ repo, planned, differs, error }) => ({ repo, planned, differs, ...(error !== undefined ? { error } : {}) })) };
    },
    /** The user asked for a retrospective, finished or not: the orchestrator gets the data and writes it up. */
    async requestRetrospective(workspace: WorkspaceId): Promise<void> {
      const orchestrator = await guards.orchestratorOf(workspace);
      if (!orchestrator) throw new ConflictError('This workspace has no orchestrator to write a retrospective.');
      await inbox.add(workspace, orchestrator.id, taskTold('message:drums-retro-request', retroRequest(await retrospective(workspace))));
    },
    /** The workspace switched strategy: its orchestrator hears the new playbook. Running tasks go on as they are. */
    async strategyChanged(workspace: WorkspaceId): Promise<void> {
      const [orchestrator, strategy] = await Promise.all([guards.orchestratorOf(workspace), strategyOf(workspace)]);
      if (!orchestrator || !strategy) return;
      await inbox.add(workspace, orchestrator.id, toldWrapper(strategyChangedMessage, strategyBlock(strategy, await guards.settings(workspace), 'drums-strategy-changed')));
    },
    /** For the end-of-turn check: a task agent that reported, or asked and waits for the orchestrator's answer, owes nothing. A turn that asks the user runs no checks. */
    owesReport: (workspace: WorkspaceId, agent: AgentId) => {
      const k = key(workspace, agent);
      return !reports.has(k) && !asking.has(k);
    },
    /** Updates still waiting for an agent that runs. */
    pendingFor: inbox.pendingFor,
    /** After a restart: tasks paused by the usage limit get their timed resume again. */
    async recover() {
      for (const workspace of await workspaceIds()) await limitPause.recover(workspace);
    },
    close() {
      for (const unsubscribe of subscriptions) unsubscribe();
      limitPause.close();
    },
  };
}
