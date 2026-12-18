import type { Agent, AgentId, PermissionDecision, ToldPart, WorkspaceId } from '@drums/protocol';
import { ConflictError, NotFoundError } from '../errors.js';
import type { AgentBackend, AgentEvent, AgentSession, AgentSessionOptions } from '../ports/agent-backend.js';
import type { Clock } from '../ports/clock.js';
import type { AgentClaims } from './agent-claims.js';
import type { HandoverRequest } from './agent-handover.js';
import type { AgentPermissions } from './agent-permissions.js';
import type { AgentRecords } from './agent-records.js';
import type { ReplyStreaming } from '../posts/reply-streaming.js';
import type { EndOfTurn, TurnInProgress } from './turn-checks/end-of-turn.js';
import type { ToldLog } from '../told/told-log.js';
import { asTold, joinTold, type Sayable, type Told } from '../told/told.js';

/** What only exists while the server runs. */
interface Live {
  session: AgentSession;
  stopping: boolean;
  /** `request_input` was called this turn, so ending it means Needs input, not review. */
  wantsInput: boolean;
  /** Asked for this turn, and acted on only when the turn really ends. Here and not on `turn`, because a nudge replaces that. */
  handover?: HandoverRequest | undefined;
  /** The turn that just ended was ended by Stop. */
  stopped: boolean;
  /** The end-of-turn checks or a handover are running: no turn is in progress to interrupt. */
  settling: boolean;
  /** A stored session that hasn't yet shown it could resume. */
  unproven: boolean;
  /** Given up on, or shutting down: whatever it still reports means nothing. */
  abandoned: boolean;
  /** The message of the turn in progress, to send again if a stored session turns out not to resume. */
  sent?: Told;
  turn: TurnInProgress;
}

export interface AgentSessionsDeps {
  backend: AgentBackend;
  clock: Clock;
  records: AgentRecords;
  claims: AgentClaims;
  permissions: AgentPermissions;
  endOfTurn: EndOfTurn;
  /** Where a post being written goes, so the browser can read it out before it lands. */
  replies: Pick<ReplyStreaming, 'toolInput' | 'ended'>;
  /** Read when a session opens: an agent keeps the prompt version it started with. `told` is its prompt in parts, to record. */
  options(workspace: WorkspaceId, agent: Agent): Promise<AgentSessionOptions & { told?: ToldPart[] }>;
  /** What a session that starts over needs up front, having lost its conversation. */
  overview(workspace: WorkspaceId, agent: AgentId): Promise<Told>;
  /** Where what each session is sent is written down. */
  told: Pick<ToldLog, 'record'>;
  /** The turn ended cleanly with a handover recorded. Never rejects. */
  handOver(workspace: WorkspaceId, sender: AgentId, request: HandoverRequest): Promise<void>;
  /**
   * The agent's turn is over, however it ended: what was held for it can go. A no-op while it is still claimed.
   * `stopped`: the user's Stop ended it. Never rejects.
   */
  turnOver(workspace: WorkspaceId, agent: AgentId, stopped?: boolean): Promise<void>;
}

export type AgentSessions = ReturnType<typeof createAgentSessions>;

/** Running sessions: opening them, following their events, and what those do to the agent's status. */
export function createAgentSessions({ backend, clock, records, claims, permissions, endOfTurn, replies, options, overview, told, handOver, turnOver }: AgentSessionsDeps) {
  const live = new Map<AgentId, Live>();
  /** Agents whose next message opens a new session on purpose: it goes after the overview, as after a failed resume. */
  const fresh = new Set<AgentId>();

  const newTurn = (answering: string[] = []): TurnInProgress => ({ startedAt: clock.now().toISOString(), writes: [], answering });

  const whenRequested = async (workspace: WorkspaceId, agent: AgentId, event: Extract<AgentEvent, { type: 'permission.requested' }>) => {
    const { id, tool, title, detail } = event;
    await permissions.add(workspace, agent, { id, tool, title, detail });
    await records.setStatus(workspace, agent, 'input');
  };

  /** With nothing left to answer, the turn is going again. */
  const backToWork = async (workspace: WorkspaceId, agent: AgentId) => {
    if (claims.has(agent) && (await permissions.pendingCalls(workspace, agent)).length === 0) {
      await records.setStatus(workspace, agent, 'running');
    }
  };

  /** Sends a nudge if the checks find one, keeping the agent claimed and running. False if the turn is really over. */
  const nudged = async (workspace: WorkspaceId, agent: AgentId, state: Live) => {
    state.settling = true;
    try {
      const nudge = await endOfTurn.review(workspace, agent, state.turn);
      // Stop was pressed while the checks ran.
      if (!nudge || state.stopping) return false;
      state.turn = newTurn(nudge.checks);
      await state.session.send(nudge.message.text);
      await told.record(workspace, agent, 'nudge', nudge.message.parts);
      return true;
    } catch (error) {
      await records.addError(workspace, agent, error instanceof Error ? error.message : String(error));
      return false;
    } finally {
      state.settling = false;
    }
  };

  /** Holds the sender throughout, so a message can't start a turn that the handover then marks as idle. */
  const firing = async (workspace: WorkspaceId, agent: AgentId, state: Live, request: HandoverRequest) => {
    state.settling = true;
    try {
      await handOver(workspace, agent, request);
    } finally {
      state.settling = false;
      // Stop pressed during it has nothing to stop, and must not count against the next turn.
      state.stopping = false;
      claims.release(agent);
    }
  };

  /** Every ended turn is written down exactly once, before anything decides what comes next. */
  const recordTurn = async (workspace: WorkspaceId, agent: AgentId, state: Live, event: Extract<AgentEvent, { type: 'turn.ended' }>) => {
    try {
      const outcome = state.stopping ? 'stopped' : event.outcome;
      await records.addTurn(workspace, agent, { startedAt: state.turn.startedAt, outcome, usage: event.usage, until: event.until });
    } catch (error) {
      // Bookkeeping never gets in the way of the agent's own work.
      await records.addError(workspace, agent, `Could not record the turn: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const whenEnded = async (workspace: WorkspaceId, agent: AgentId, state: Live, event: Extract<AgentEvent, { type: 'turn.ended' }>) => {
    state.stopped = false;
    await recordTurn(workspace, agent, state, event);
    if (state.unproven && event.outcome === 'error' && !state.stopping) return startOver(workspace, agent, state);
    state.unproven = false;
    await permissions.expireAll(workspace, agent);
    // Stop, a failed turn and a turn that ends by asking the user all run no checks.
    if (event.outcome === 'success' && !state.stopping && !state.wantsInput && (await nudged(workspace, agent, state))) return undefined;
    const { stopping, wantsInput, handover } = state;
    state.stopped = stopping;
    state.stopping = false;
    state.wantsInput = false;
    state.handover = undefined;
    // Any other ending drops the handover. Only down here: the row it may add must outlive `expireAll` above.
    if (handover && event.outcome === 'success' && !stopping && !wantsInput) return firing(workspace, agent, state, handover);
    claims.release(agent);
    if (stopping) return records.setStatus(workspace, agent, 'idle');
    if (event.outcome === 'ceiling') {
      // No failure either: the task it works on decides what comes next (see orchestration).
      await records.addStep(workspace, { kind: 'tool', agent, at: clock.now().toISOString(), tool: 'drums', summary: 'Stopped at the model calls this task allows.' });
      return records.setStatus(workspace, agent, 'idle');
    }
    if (event.outcome === 'limited') {
      // No failure: the session stays, and carries on once the limit resets (see orchestration for tasks).
      const when = event.until ? ` until ${event.until}` : '';
      await records.addStep(workspace, { kind: 'tool', agent, at: clock.now().toISOString(), tool: 'drums', summary: `Paused by the usage limit${when}. The same session carries on after the reset.` });
      return records.setStatus(workspace, agent, 'idle');
    }
    if (event.outcome === 'error') {
      await records.addError(workspace, agent, event.error ?? 'The turn failed.');
      return records.setStatus(workspace, agent, 'idle');
    }
    return records.setStatus(workspace, agent, wantsInput ? 'input' : 'review');
  };

  const handle = async (workspace: WorkspaceId, agent: AgentId, state: Live, event: AgentEvent): Promise<void> => {
    if (event.type === 'tool-input-delta') return replies.toolInput(workspace, agent, event);
    const at = clock.now().toISOString();
    if (event.type === 'session') {
      state.unproven = false;
      return void (await records.patch(workspace, agent, { sessionId: event.sessionId }));
    }
    if (event.type === 'step') {
      state.turn.writes.push(...(event.writes ?? []));
      return records.addStep(workspace, { kind: 'tool', agent, at, tool: event.tool, summary: event.summary });
    }
    if (event.type === 'text') return records.addStep(workspace, { kind: 'text', agent, at, text: event.text });
    if (event.type === 'permission.requested') return whenRequested(workspace, agent, event);
    if (event.type === 'permission.cancelled') {
      await permissions.settle(workspace, event.id, 'expired');
      return backToWork(workspace, agent);
    }
    replies.ended(workspace, agent);
    await whenEnded(workspace, agent, state, event);
    return turnOver(workspace, agent, state.stopped);
  };

  /** Runs for the life of a session. If it dies mid-turn the agent goes idle and the next message resumes it. */
  const consume = async (workspace: WorkspaceId, agent: AgentId, state: Live) => {
    let failure: string | undefined;
    try {
      for await (const event of state.session.events) {
        if (state.abandoned) return;
        await handle(workspace, agent, state, event);
      }
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
    }
    replies.ended(workspace, agent);
    if (state.abandoned) return;
    if (state.unproven && claims.has(agent)) return void (await startOver(workspace, agent, state));
    if (live.get(agent) === state) live.delete(agent);
    // A handover row outlives its turn, so an agent that holds no claim can still be waiting on one.
    const expired = await permissions.expireAll(workspace, agent);
    if (!claims.release(agent) && !failure && expired === 0) return;
    await records.addError(workspace, agent, failure ?? 'The session ended unexpectedly.');
    await records.setStatus(workspace, agent, 'idle');
    await turnOver(workspace, agent);
  };

  const open = async (workspace: WorkspaceId, agent: Agent) => {
    const existing = live.get(agent.id);
    if (existing) return existing;
    const { told: prompt, ...sessionOptions } = await options(workspace, agent);
    const session = agent.sessionId ? await backend.resume(agent.sessionId, sessionOptions) : await backend.start(sessionOptions);
    // A resumed session keeps the prompt it started with, so only a new one has a start to record.
    if (!agent.sessionId && prompt) await told.record(workspace, agent.id, 'start', prompt);
    const state: Live = { session, stopping: false, stopped: false, wantsInput: false, settling: false, unproven: !!agent.sessionId, abandoned: false, turn: newTurn() };
    live.set(agent.id, state);
    void consume(workspace, agent.id, state);
    return state;
  };

  const send = async (workspace: WorkspaceId, agent: AgentId, state: Live, message: Told) => {
    state.turn = newTurn();
    state.sent = message;
    await state.session.send(message.text);
    // Only once the session took it: a send that fails and is retried in a new session is recorded once.
    await told.record(workspace, agent, 'message', message.parts);
  };

  /** Forgets the stored session, so a session that can't resume never wedges its agent. Its message goes to a new one. */
  const forget = async (workspace: WorkspaceId, agent: AgentId, sent: Told | undefined) => {
    await records.patch(workspace, agent, { sessionId: undefined });
    await records.addStep(workspace, { kind: 'tool', agent, at: clock.now().toISOString(), tool: 'drums', summary: 'The stored session could not resume, so this agent starts a new one. It keeps the workspace but not its earlier conversation.' });
    return sent === undefined ? undefined : joinTold([await overview(workspace, agent), sent]);
  };

  /** Claimed throughout: as far as the user can tell this is still the turn they started. */
  async function startOver(workspace: WorkspaceId, agent: AgentId, state: Live) {
    state.abandoned = true;
    if (live.get(agent) === state) live.delete(agent);
    state.session.close();
    await permissions.expireAll(workspace, agent);
    const text = await forget(workspace, agent, state.sent);
    if (text !== undefined) return void (await deliver(workspace, agent, text));
    claims.release(agent);
    await records.setStatus(workspace, agent, 'idle');
  }

  /** False if the session could not take it; the failure is then in the thread as an error step. */
  async function deliver(workspace: WorkspaceId, id: AgentId, said: Sayable): Promise<boolean> {
    let message = asTold(said);
    try {
      // Only a handover row can still be pending here, and a message or Send to its agent overtakes it.
      await permissions.expireAll(workspace, id);
      await records.setStatus(workspace, id, 'running');
      const agent = await records.find(workspace, id);
      if (fresh.delete(id)) message = joinTold([await overview(workspace, id), message]);
      try {
        await send(workspace, id, await open(workspace, agent), message);
      } catch (error) {
        if (!agent.sessionId || live.has(id)) throw error;
        const again = (await forget(workspace, id, message)) as Told;
        await send(workspace, id, await open(workspace, await records.find(workspace, id)), again);
      }
      return true;
    } catch (error) {
      claims.release(id);
      await records.addError(workspace, id, error instanceof Error ? error.message : String(error));
      await records.setStatus(workspace, id, 'idle');
      await turnOver(workspace, id);
      return false;
    }
  }

  return {
    deliver,
    async stop(workspace: WorkspaceId, id: AgentId) {
      await records.find(workspace, id);
      const state = live.get(id);
      if (!state || !claims.has(id)) return;
      state.stopping = true;
      if (!state.settling) await state.session.interrupt();
    },
    wantsInput(id: AgentId) {
      const state = live.get(id);
      if (state) state.wantsInput = true;
    },
    /** One per turn. Fires when the turn really ends; see `whenEnded`. */
    requestHandover(id: AgentId, request: HandoverRequest) {
      const state = live.get(id);
      if (!state) throw new ConflictError('This agent has no session to hand over from.');
      if (state.handover) throw new ConflictError(`You already asked to hand over to ${state.handover.role} this turn.`);
      state.handover = request;
    },
    async answer(workspace: WorkspaceId, agent: AgentId, id: string, decision: PermissionDecision) {
      const request = (await permissions.pendingOf(workspace, agent)).find((pending) => pending.id === id);
      if (!request) throw new NotFoundError('Nothing is waiting for that answer.');
      const accepted = await live.get(agent)?.session.respondPermission(id, decision);
      if (!accepted) {
        await permissions.settle(workspace, id, 'expired');
        await records.setStatus(workspace, agent, 'idle');
        claims.release(agent);
        throw new ConflictError('The session that asked is gone. Send a message to carry on.');
      }
      await permissions.settle(workspace, id, decision === 'allow' ? 'allowed' : 'denied');
      await backToWork(workspace, agent);
    },
    /** Ends the session; the next message opens a new one and goes after the overview. */
    startFresh(id: AgentId) {
      const state = live.get(id);
      if (state) {
        state.abandoned = true;
        state.session.close();
      }
      live.delete(id);
      fresh.add(id);
    },
    /** Ends the session without a word from it. A stored one resumes with the next message. */
    close(id: AgentId) {
      const state = live.get(id);
      if (state) {
        state.abandoned = true;
        state.session.close();
      }
      live.delete(id);
      claims.release(id);
    },
    closeAll() {
      // What they say while closing changes nothing: `recover` sets things straight at the next start.
      for (const state of live.values()) {
        state.abandoned = true;
        state.session.close();
      }
      live.clear();
      claims.clear();
    },
  };
}
