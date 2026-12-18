import { inCore, notOrchestrator, type MessageBlock } from '../anatomy/block.js';
import { FINAL_TASK_STATUSES, type TaskStatus } from '@drums/protocol';
import type { Agent, AgentId, Focus, HeldMessage, NudgeCounts, PermissionDecision, PermissionRequest, RoleId, TaskId, WorkspaceId } from '@drums/protocol';
import type { ArtifactService } from '../artifacts/artifact-service.js';
import type { CodeService } from '../code/code-service.js';
import type { EventBus } from '../events/event-bus.js';
import { ConflictError, InvalidError, NotFoundError } from '../errors.js';
import { focusBlock, focusMessage } from '../focus/focus-block.js';
import { imagesBlock, imagesMessage, savePastedImages, type PastedImage } from '../images/pasted-images.js';
import { workspaceOverview, workspaceOverviewParts } from '../overview/overview.js';
import type { AgentBackend } from '../ports/agent-backend.js';
import type { Clock } from '../ports/clock.js';
import type { Ids } from '../ports/ids.js';
import type { RolePicker } from '../ports/role-picker.js';
import type { ImageStore, PostStore, TaskStore, TurnStore, WorkspaceStore } from '../ports/store.js';
import type { PostService } from '../posts/post-service.js';
import { pickOneRole } from '../roles/pick-role.js';
import type { RoleRegistry } from '../roles/registry.js';
import { bindTool } from '../tools/bind.js';
import type { ToolRegistry } from '../tools/registry.js';
import type { ToolServices } from '../tools/tool-definition.js';
import { createAgentClaims } from './agent-claims.js';
import { createAgentHandover, isHandoverRow, type AgentOpening, type HandoverRequest } from './agent-handover.js';
import { uniqueAgentName } from './agent-name.js';
import { createAgentPermissions } from './agent-permissions.js';
import { createAgentRecords, refuseIfArchived } from './agent-records.js';
import { createAgentSessions } from './agent-sessions.js';
import { createReplyStreaming } from '../posts/reply-streaming.js';
import { createHeldMessages, type Outgoing } from './held-messages.js';
import { createEndOfTurn } from './turn-checks/end-of-turn.js';
import type { TurnCheckRegistry } from './turn-checks/registry.js';
import type { TurnCheckServices } from './turn-checks/turn-check.js';
import type { RolePromptService } from '../roles/role-prompt-service.js';
import { promptParts } from '../told/prompt-parts.js';
import type { ToldLog } from '../told/told-log.js';
import { joinTold, toldUser, toldWrapper, type Sayable } from '../told/told.js';

/** What ties an agent started for a task to it: the task, and the agent that delegated it. */
export interface TaskLink {
  task: TaskId;
  parent: AgentId;
  /** The model calls a turn may make: the task's size. */
  maxCalls?: number;
}

export interface AgentService {
  /** Adds an agent of this role to the workspace and gives it its first message, after an overview. */
  start(workspace: WorkspaceId, role: RoleId, instruction: string): Promise<Agent>;
  /** Starts a fresh agent for a task, linked to it and to the agent that delegated it. */
  startForTask(workspace: WorkspaceId, role: RoleId, opening: AgentOpening, link: TaskLink): Promise<{ agent: Agent; delivered: boolean }>;
  /** A line in this agent's thread about something that went wrong around it. */
  reportError(workspace: WorkspaceId, agent: AgentId, text: string): Promise<void>;
  /** Add agent: drums picks the role from the instruction. */
  add(workspace: WorkspaceId, instruction: string): Promise<Agent>;
  /**
   * A message from the composer: it shows in the thread and goes to the agent. While the agent runs it is
   * held, and goes when the turn ends (spec §5.2). A finished agent resumes its session with it.
   */
  send(workspace: WorkspaceId, agent: AgentId, text: string, focus?: Focus, images?: PastedImage[], about?: TaskId): Promise<{ held: boolean }>;
  /** Refuses unless every one of these agents is open, so a Send that names them can go all or none. */
  checkOpen(workspace: WorkspaceId, agents: AgentId[]): Promise<void>;
  /**
   * Gives the agent this message now if it is free, or holds it until its turn ends. Whatever was held for it
   * goes along first, in one message. `failed`: its session could not take it (an error step says why).
   */
  dispatch(workspace: WorkspaceId, agent: AgentId, outgoing: Outgoing): Promise<'sent' | 'held' | 'failed'>;
  /** What waits for an agent's turn to end, oldest first. */
  held(workspace: WorkspaceId): HeldMessage[];
  /** Drops a held message or Send group: it never goes. */
  cancelHeld(workspace: WorkspaceId, id: string): Promise<void>;
  /** Stop and send now: stops the agent, and what was held for it goes as soon as the turn is over. Plain Stop keeps it held. */
  sendNow(workspace: WorkspaceId, agent: AgentId): Promise<void>;
  /** It runs, or something is held for it: closing it now would lose that. */
  busy(workspace: WorkspaceId, agent: AgentId): boolean;
  /** Holds these agents for a `deliver`, all or none: refused if any of them runs, so nothing is half sent. */
  reserve(workspace: WorkspaceId, agents: AgentId[]): Promise<void>;
  release(agents: AgentId[]): void;
  /**
   * Delivers text to a reserved agent without a thread entry.
   * False if the session could not take it; the failure is then in the thread as an error step.
   */
  deliver(workspace: WorkspaceId, agent: AgentId, text: Sayable): Promise<boolean>;
  stop(workspace: WorkspaceId, agent: AgentId): Promise<void>;
  /**
   * Ends the agent's session, whatever it was doing, and takes it out of the workspace. What it posted stays.
   * What was held for it never goes: an error step names it, and held answers are pending again.
   */
  close(workspace: WorkspaceId, agent: AgentId): Promise<void>;
  /**
   * Opens a closed agent again whose task is over, for follow-up questions in its own session. Its task stays as
   * it is. It closes again by itself when a turn ends, unless something waits on the user (spec §4.1).
   */
  reopen(workspace: WorkspaceId, agent: AgentId): Promise<Agent>;
  /** Why a reopened agent may not edit files right now: a Coder task runs. Undefined if it may. */
  editsBlocked(workspace: WorkspaceId, agent: AgentId): Promise<string | undefined>;
  /** An allow/deny row the agent waits on beyond its turn; the agent needs the user until it is answered. */
  addGate(workspace: WorkspaceId, agent: AgentId, row: Pick<PermissionRequest, 'title' | 'detail' | 'gate'>): Promise<void>;
  /** Puts the agent in Needs input with this note, at once, or when its turn ends if it runs. */
  askUser(workspace: WorkspaceId, agent: AgentId, title: string, message: string): Promise<void>;
  /**
   * Allows this many model calls per turn from the next turn on. The live session closes and the stored one
   * resumes with the next message, since a running session can't change it.
   */
  limitCalls(workspace: WorkspaceId, agent: AgentId, calls: number): Promise<void>;
  /** Ends the agent's session between turns. Its next message opens a fresh one, after the overview and its briefing. */
  restartSession(workspace: WorkspaceId, agent: AgentId): Promise<void>;
  /** Ends every session in the workspace, as for archiving. The agents resume with their next message; what was held stays held. */
  pause(workspace: WorkspaceId): Promise<void>;
  requestInput(workspace: WorkspaceId, agent: AgentId, reason: string): Promise<void>;
  /** Records a handover, to fire when the agent's turn really ends. A refusal says why, so the agent can correct it. */
  handover(workspace: WorkspaceId, agent: AgentId, request: HandoverRequest): Promise<void>;
  /** The user sent something, so agents get a fresh run of handovers. */
  resetHandovers(workspace: WorkspaceId): Promise<void>;
  /** Allow or deny a call the agent's turn is waiting on, or a handover waiting for the user's OK. */
  answerPermission(workspace: WorkspaceId, agent: AgentId, id: string, decision: PermissionDecision): Promise<void>;
  /** How tools name agents to each other. Ids mean nothing to a model. */
  namer(workspace: WorkspaceId): Promise<(agent: AgentId) => string>;
  /** How often the end-of-turn checks had to nudge each role, over all workspaces. */
  nudges(): Promise<NudgeCounts>;
  /**
   * After a restart nothing is running, whatever the files say. A permission request whose session
   * is gone can't be answered: its row says so, and the agent goes idle instead of waiting forever.
   */
  recover(): Promise<void>;
  closeAll(): void;
}

export interface AgentServiceDeps {
  store: WorkspaceStore & PostStore & ImageStore & TurnStore & Pick<TaskStore, 'getTask' | 'listTasks'>;
  backend: AgentBackend;
  events: EventBus;
  clock: Clock;
  ids: Ids;
  roles: RoleRegistry;
  tools: ToolRegistry;
  posts: PostService;
  artifacts: ArtifactService;
  rolePicker: RolePicker;
  turnChecks: TurnCheckRegistry;
  /** Which approach each role's agents start with, and the whole prompt for a version. */
  rolePrompts: Pick<RolePromptService, 'current' | 'resolve'>;
  /** Supplied lazily: the code service is made after this one. */
  code: () => CodeService;
  /** Supplied lazily: proposals from retrospectives, for the tools. */
  proposals: () => ToolServices['proposals'];
  /** Supplied lazily, like `code`: delegation for the tools, and whether a task agent reported back. */
  orchestration: () => ToolServices['orchestration'] &
    TurnCheckServices['tasks'] & {
      /** True if the question went to the agent that delegated this agent's task, rather than to the user. */
      question(workspace: WorkspaceId, agent: AgentId, text: string): Promise<boolean>;
      /** Extra first-turn context for an agent whose session starts fresh. Empty for most. */
      briefing(workspace: WorkspaceId, agent: AgentId): Promise<string>;
      /** The user answered a gate row; it is settled already. */
      gateAnswered(workspace: WorkspaceId, row: PermissionRequest, decision: PermissionDecision): Promise<void>;
      /** The user sent a message in this workspace. */
      userSpoke(workspace: WorkspaceId): Promise<void>;
      /** Extra prompt text for this agent, such as the strategy its workspace runs. Empty for most. */
      strategyPrompt(workspace: WorkspaceId, agent: AgentId): Promise<string>;
    };
  /** What Add agent falls back on when the picker returns nothing usable. */
  firstRole: RoleId;
  /** Where what each agent is sent is written down. */
  told: Pick<ToldLog, 'record'>;
}

/** A task in these holds its worktree: a reopened agent doesn't edit meanwhile. */
const ACTIVE_TASK: readonly TaskStatus[] = ['running', 'waiting'];

/** With every message to a reopened agent: what it is for, and the rule for edits (spec §4.1). */
export const REOPENED_NOTICE = [
  '<drums-reopened>',
  'Your task is over and stays as it is; the user reopened you to ask follow-up questions or iterate, with your full context.',
  'Answer them. Do not report back: nobody waits for a result, and you close again by yourself when this turn ends.',
  'You may change code only while no Coder task runs. While one does, edits are refused: answer, and say what you would change.',
  '</drums-reopened>',
].join('\n');

export const reopenedMessage: MessageBlock = {
  id: 'message:drums-reopened',
  title: '<drums-reopened>',
  source: inCore('agents/agent-service.ts', 'REOPENED_NOTICE'),
  where: 'every-turn',
  when: 'with every message to an agent the user reopened after its task finished',
  description: 'Its task is over: answer, don\'t report back, and edit only while no Coder task runs.',
  text: REOPENED_NOTICE,
  appliesTo: notOrchestrator,
};

/** How held messages are named in an error step: a message by its start, a Send group by what it carries. */
const heldNames = (held: Outgoing[]) =>
  held
    .map(({ shown }) => {
      if (shown.kind === 'message') return `"${(shown.text ?? '').length > 60 ? `${shown.text!.slice(0, 59)}…` : shown.text}"`;
      const carries = [...(shown.items ?? []).map(({ artifact, version }) => `${artifact} v${version}`), ...(shown.repos ?? [])];
      return carries.length > 0 ? `the Send for ${carries.join(', ')}` : 'a Send note';
    })
    .join(', ');

export function createAgentService(deps: AgentServiceDeps): AgentService {
  const { store, backend, events, clock, ids, roles, tools, posts, artifacts, rolePicker, turnChecks, firstRole, rolePrompts } = deps;
  const records = createAgentRecords({ store, events, clock });
  const claims = createAgentClaims();
  const holds = createHeldMessages({ events, clock });
  const permissions = createAgentPermissions({ store, events, clock });
  const endOfTurn = createEndOfTurn({ checks: turnChecks, store, clock, roles, posts, records, services: () => ({ code: deps.code(), tasks: deps.orchestration() }) });
  const sessions = createAgentSessions({
    backend,
    clock,
    replies: createReplyStreaming({ events, clock }),
    records,
    claims,
    permissions,
    endOfTurn,
    overview: (workspace, agent) => freshStart(workspace, agent),
    told: deps.told,
    handOver: (workspace, sender, request) => handover.whenTurnEnded(workspace, sender, request),
    turnOver: async (workspace, agent, stopped) => {
      await flushHeld(workspace, agent, stopped);
      await closeIfReopened(workspace, agent);
    },
    async options(workspace, agent) {
      const role = roles.get(agent.role);
      // In an orchestrated workspace an agent started for a task reports back instead of handing over.
      const orchestrated = agent.task !== undefined && (await store.getWorkspace(workspace))?.mode === 'orchestrated';
      // A reopened agent's task is over: it neither reports back nor hands over, it answers the user.
      const withoutHandover = role.tools.filter((id) => id !== 'handover');
      const toolIds = agent.reopened ? withoutHandover : orchestrated ? [...withoutHandover, 'report_back'] : role.tools;
      const version = agent.promptVersion ?? 0;
      const strategy = await deps.orchestration().strategyPrompt(workspace, agent.id);
      const { prompt, approach, missing } = await rolePrompts.resolve(role.id, version, [strategy]);
      if (missing) await records.addError(workspace, agent.id, `Version ${version} of the ${role.name} approach is gone, so this agent runs with the built-in one.`);
      const ctx = {
        workspace,
        agent: agent.id,
        ...(role.defaultArtifactKind ? { defaultArtifactKind: role.defaultArtifactKind } : {}),
        services: { posts, artifacts, agents: service, code: lazyCode, orchestration: lazyOrchestration, proposals: lazyProposals },
      };
      return {
        cwd: store.workspacePath(workspace),
        prompt,
        tools: toolIds.map((id) => bindTool(tools.get(id), ctx)),
        access: role.access ?? 'tools-only',
        ...(role.writesDesigns ? { writesDesigns: true } : {}),
        ...(agent.maxCalls ? { maxTurns: agent.maxCalls } : {}),
        ...(agent.reopened ? { editsBlocked: () => service.editsBlocked(workspace, agent.id) } : {}),
        told: promptParts({ approach, strategy, shared: role.shared, tools: toolIds.map((id) => tools.get(id)) }),
      };
    },
  });
  const lazyCode: ToolServices['code'] = {
    impact: (...args) => deps.code().impact(...args),
    models: (...args) => deps.code().models(...args),
  };
  const lazyProposals: ToolServices['proposals'] = {
    propose: (...args) => deps.proposals().propose(...args),
    apply: (...args) => deps.proposals().apply(...args),
  };
  const lazyOrchestration: ToolServices['orchestration'] = {
    delegate: (...args) => deps.orchestration().delegate(...args),
    report: (...args) => deps.orchestration().report(...args),
    answer: (...args) => deps.orchestration().answer(...args),
    retry: (...args) => deps.orchestration().retry(...args),
    cancel: (...args) => deps.orchestration().cancel(...args),
    board: (...args) => deps.orchestration().board(...args),
    decide: (...args) => deps.orchestration().decide(...args),
    proposePlan: (...args) => deps.orchestration().proposePlan(...args),
    finishJob: (...args) => deps.orchestration().finishJob(...args),
  };
  const overviewDeps = { store, artifacts, posts, roles, code: deps.code };
  const overview = (workspace: WorkspaceId, reader: AgentId) => workspaceOverviewParts(overviewDeps, workspace, reader);
  /** For a session that starts over without its conversation: the overview, and the briefing if the agent gets one. */
  const freshStart = async (workspace: WorkspaceId, agent: AgentId) => {
    const [view, briefing] = await Promise.all([overview(workspace, agent), deps.orchestration().briefing(workspace, agent)]);
    return joinTold([view, briefing ? toldWrapper({ id: 'message:drums-briefing', title: '<drums-briefing>' }, briefing) : undefined]);
  };

  /** The agent is new, so the overview goes in front of what it is told. */
  const startAgent = async (workspace: WorkspaceId, roleId: RoleId, { post, text }: AgentOpening, link?: TaskLink) => {
    if (!roles.has(roleId)) throw new InvalidError(`Unknown role: ${roleId}.`);
    const role = roles.get(roleId);
    const id = ids.next();
    const promptVersion = await rolePrompts.current(role.id);
    const added = await store.updateWorkspace(workspace, (w) => ({
      ...w,
      agents: [...w.agents, { id, role: role.id, name: uniqueAgentName(role.name, w.agents), status: 'idle', promptVersion, ...link }],
    }));
    const agent = added.agents.find((a) => a.id === id) as Agent;
    claims.add(id);
    const message = await claims.whilePreparing(id, async () => {
      events.emit({ type: 'agent.added', workspace, agent });
      await posts.add(workspace, id, post);
      return joinTold([await overview(workspace, id), text]);
    });
    return { agent, delivered: await sessions.deliver(workspace, id, message) };
  };

  /** What was held for an agent and won't go: messages are held again, without a second thread entry; Send groups are released. */
  const giveBack = async (workspace: WorkspaceId, id: AgentId, held: Outgoing[], inThread: boolean) => {
    if (held.length === 0) return;
    const messages = held.filter((out) => out.shown.kind === 'message');
    for (const out of messages) holds.add(workspace, id, inThread ? { ...out, before: undefined } : out);
    const groups = held.filter((out) => out.shown.kind !== 'message');
    for (const out of groups) await out.released?.();
    const again = messages.length > 0 ? ` ${heldNames(messages)} ${messages.length === 1 ? 'is' : 'are'} held again: Send now or Cancel.` : '';
    const pending = groups.length > 0 ? ` The answers of ${heldNames(groups)} are pending again.` : '';
    await records.addError(workspace, id, `What was held did not go.${again}${pending}`);
  };

  /**
   * Before, the message, after: all in order, as one message. False if the session could not take it; what was
   * held then is given back. `extra` is the new message that goes with what was held.
   */
  const deliverAll = async (workspace: WorkspaceId, id: AgentId, held: Outgoing[], extra?: Outgoing) => {
    const outgoing = extra ? [...held, extra] : held;
    try {
      await claims.whilePreparing(id, async () => {
        for (const out of outgoing) await out.before?.();
      });
    } catch (error) {
      await giveBack(workspace, id, held, false).catch(() => undefined);
      throw error;
    }
    const notice = (await records.find(workspace, id)).reopened ? toldWrapper(reopenedMessage, REOPENED_NOTICE) : undefined;
    if (!(await sessions.deliver(workspace, id, joinTold([notice, ...outgoing.map((out) => out.text)])))) {
      await giveBack(workspace, id, held, true);
      return false;
    }
    for (const out of outgoing) await out.after?.();
    return true;
  };

  /** Agents whose Stop came from Stop and send now: their held messages go when that turn is over. */
  const sendAfterStop = new Set<AgentId>();

  /**
   * The agent's turn is over: what was held for it goes, unless something claimed it first, or the user stopped
   * it with a plain Stop: then it stays held (spec §5.2). Never rejects.
   */
  async function flushHeld(workspace: WorkspaceId, id: AgentId, stopped = false) {
    if (claims.has(id)) return;
    const asked = sendAfterStop.delete(id);
    if ((stopped && !asked) || !holds.has(workspace, id)) return;
    claims.add(id);
    try {
      await deliverAll(workspace, id, holds.take(workspace, id));
    } catch (error) {
      await records.addError(workspace, id, `Could not deliver what was held: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /**
   * A reopened agent's turn is over: it closes again, unless it runs on, something is held for it, or it waits
   * on the user (its own `request_input`, or a row only the user can answer). Never rejects.
   */
  async function closeIfReopened(workspace: WorkspaceId, id: AgentId) {
    try {
      const agent = await records.find(workspace, id);
      if (!agent.reopened || agent.closed || agent.status === 'input' || service.busy(workspace, id)) return;
      if ((await permissions.pendingOf(workspace, id)).length > 0) return;
      await service.close(workspace, id);
    } catch (error) {
      await records.addError(workspace, id, `Could not close it again: ${error instanceof Error ? error.message : String(error)}`).catch(() => undefined);
    }
  }

  const handover = createAgentHandover({ store, ids, roles, posts, records, claims, permissions, startAgent, deliver: sessions.deliver });

  const service: AgentService = {
    async start(workspace, roleId, instruction) {
      const { agent } = await startAgent(workspace, roleId, { post: { kind: 'message', text: instruction }, text: toldUser(instruction) });
      return agent;
    },
    startForTask: (workspace, roleId, opening, link) => startAgent(workspace, roleId, opening, link),
    reportError: (workspace, agent, text) => records.addError(workspace, agent, text),
    async add(workspace, instruction) {
      const [view, found] = await Promise.all([workspaceOverview(overviewDeps, workspace), store.getWorkspace(workspace)]);
      refuseIfArchived(found);
      // Until its first message starts the orchestrator, an agent added here would be taken for it.
      const orchestrated = found?.mode === 'orchestrated';
      if (orchestrated && !found.agents.some((agent) => roles.has(agent.role) && roles.get(agent.role).orchestrates)) {
        throw new ConflictError('This workspace starts with its orchestrator: send it your first message.');
      }
      const hasRepos = (found?.repos.length ?? 0) > 0;
      const pick = await pickOneRole({ picker: rolePicker, roles, fallback: firstRole }, { instruction, overview: view, hasRepos });
      const started = await service.start(workspace, pick.role, pick.instruction);
      // Installs that failed when the workspace opened with no agent are told to the first one added.
      if (found?.failedInstalls) {
        await store.updateWorkspace(workspace, (w) => {
          const next = { ...w };
          delete next.failedInstalls;
          return next;
        });
        for (const { repo, error } of found.failedInstalls) {
          await records.addError(workspace, started.id, `Could not install the dependencies of ${repo}: ${error}`);
        }
      }
      return started;
    },
    async send(workspace, id, text, focus, images = [], about) {
      await records.findOpen(workspace, id);
      await handover.reset(workspace);
      await deps.orchestration().userSpoke(workspace);
      const task = about ? await store.getTask(workspace, about) : undefined;
      if (about && !task) throw new NotFoundError(`No task ${about}.`);
      const block = focusBlock(focus, focus && (await artifacts.get(workspace, focus.artifact)), await service.namer(workspace), task);
      const saved = await savePastedImages(store, ids, workspace, images);
      const pasted = imagesBlock(saved);
      const result = await service.dispatch(workspace, id, {
        text: {
          text: `${block ? `${block}\n` : ''}${text}${pasted}`,
          parts: [...(block ? toldWrapper(focusMessage, block).parts : []), ...toldUser(text).parts, ...(pasted ? toldWrapper(imagesMessage, pasted.trim()).parts : [])],
        },
        shown: { kind: 'message', text },
        // In the thread when it goes, so a held message shows where the agent read it.
        before: async () =>
          void (await posts.add(workspace, id, { kind: 'message', text, ...(focus ? { focus } : {}), ...(about ? { about } : {}), ...(saved.length > 0 ? { images: saved.map(({ name }) => name) } : {}) })),
      });
      return { held: result === 'held' };
    },
    async checkOpen(workspace, wanted) {
      await Promise.all(wanted.map((id) => records.findOpen(workspace, id)));
    },
    async dispatch(workspace, id, outgoing) {
      await records.findOpen(workspace, id);
      // Synchronous from the check to the hold or the claim: a turn that ends in between would leave it held forever.
      if (claims.has(id)) {
        holds.add(workspace, id, outgoing);
        return 'held';
      }
      claims.add(id);
      return (await deliverAll(workspace, id, holds.take(workspace, id), outgoing)) ? 'sent' : 'failed';
    },
    held: (workspace) => holds.list(workspace),
    async cancelHeld(workspace, id) {
      await holds.cancel(workspace, id).released?.();
    },
    async sendNow(workspace, id) {
      await records.findOpen(workspace, id);
      if (!claims.has(id)) return flushHeld(workspace, id);
      sendAfterStop.add(id);
      await sessions.stop(workspace, id);
    },
    busy: (workspace, id) => claims.has(id) || holds.has(workspace, id),
    async reserve(workspace, wanted) {
      claims.claimAll(await Promise.all(wanted.map((id) => records.findOpen(workspace, id))));
    },
    release(agents) {
      for (const id of agents) claims.release(id);
    },
    deliver: sessions.deliver,
    stop: sessions.stop,
    async close(workspace, id) {
      await records.findOpen(workspace, id);
      sessions.close(id);
      sendAfterStop.delete(id);
      const dropped = holds.drop(workspace, id);
      if (dropped.length > 0) {
        for (const out of dropped) await out.released?.();
        const groups = dropped.some((out) => out.shown.kind !== 'message') ? ' Held answers are pending again.' : '';
        await records.addError(workspace, id, `Closed with ${heldNames(dropped)} still held, so ${dropped.length === 1 ? 'it' : 'they'} never went.${groups}`);
      }
      await permissions.expireAll(workspace, id);
      await records.patch(workspace, id, { closed: true, reopened: undefined, status: 'idle' });
      events.emit({ type: 'agent.closed', workspace, agent: id });
    },
    async reopen(workspace, id) {
      const found = await store.getWorkspace(workspace);
      refuseIfArchived(found);
      const agent = await records.find(workspace, id);
      if (!agent.closed) throw new ConflictError(`${agent.name} is open already.`);
      if (roles.has(agent.role) && roles.get(agent.role).orchestrates) throw new ConflictError(`${agent.name} orchestrates: it is not reopened, start a new one instead.`);
      if (!agent.task) throw new ConflictError(`${agent.name} worked on no task: only a finished task's agent can be reopened.`);
      const task = await store.getTask(workspace, agent.task);
      if (!task || !FINAL_TASK_STATUSES.includes(task.status)) throw new ConflictError(`${agent.name}'s task ${agent.task} is ${task?.status ?? 'gone'}: reopen it once the task is over.`);
      // Checked again inside the update, so two tabs reopening at once give one step and one event.
      // The size it had for its task bounds a task's turn, not a follow-up conversation the user drives.
      await store.updateWorkspace(workspace, (w) => ({
        ...w,
        agents: w.agents.map((a) => {
          if (a.id !== id) return a;
          if (!a.closed) throw new ConflictError(`${a.name} is open already.`);
          return { ...a, closed: false, reopened: true, status: 'idle', maxCalls: undefined };
        }),
      }));
      await records.addStep(workspace, { kind: 'tool', agent: id, at: clock.now().toISOString(), tool: 'drums', summary: 'Reopened for follow-up questions. It closes again when its turn ends.' });
      const reopened = await records.find(workspace, id);
      events.emit({ type: 'agent.reopened', workspace, agent: reopened });
      return reopened;
    },
    async editsBlocked(workspace, id) {
      const agent = await records.find(workspace, id).catch(() => undefined);
      if (!agent?.reopened) return undefined;
      const coding = (await store.listTasks(workspace)).find((task) => task.agent !== id && ACTIVE_TASK.includes(task.status) && roles.has(task.role) && roles.get(task.role).needsRepo === true);
      return coding ? `${agent.name} was reopened, and task ${coding.id} (${coding.role}) is changing code right now: answer, but don't edit files until it is over.` : undefined;
    },
    async addGate(workspace, id, row) {
      await records.findOpen(workspace, id);
      await permissions.add(workspace, id, { id: `gate-${ids.next()}`, tool: row.gate?.kind === 'plan' ? 'propose_plan' : 'delegate', ...row });
      sessions.wantsInput(id);
      await records.setStatus(workspace, id, 'input');
    },
    async askUser(workspace, id, title, message) {
      sessions.wantsInput(id);
      await posts.add(workspace, id, { kind: 'note', title, message });
      await records.setStatus(workspace, id, 'input');
    },
    async limitCalls(workspace, id, calls) {
      await records.find(workspace, id);
      sessions.close(id);
      await records.patch(workspace, id, { maxCalls: calls });
    },
    async restartSession(workspace, id) {
      await records.find(workspace, id);
      sessions.startFresh(id);
      await records.patch(workspace, id, { sessionId: undefined });
    },
    async pause(workspace) {
      for (const agent of (await store.getWorkspace(workspace))?.agents ?? []) {
        sessions.close(agent.id);
        const expired = await permissions.expireAll(workspace, agent.id);
        if (agent.status === 'running' || expired > 0) await records.setStatus(workspace, agent.id, 'idle');
      }
    },
    async requestInput(workspace, id, reason) {
      // A task agent asks the agent that delegated its task. Its turn then ends in review: the user isn't asked.
      // A role that talks to the user (the Review Buddy) asks the user instead, and its task stays running.
      const routed = await deps.orchestration().question(workspace, id, reason);
      if (!routed) sessions.wantsInput(id);
      await posts.add(workspace, id, { kind: 'note', title: routed ? 'Asked' : 'Needs input', message: reason });
      if (!routed) await records.setStatus(workspace, id, 'input');
    },
    async handover(workspace, id, request) {
      await handover.validate(workspace, id, request.role);
      sessions.requestHandover(id, request);
    },
    resetHandovers: (workspace) => handover.reset(workspace),
    async answerPermission(workspace, agent, id, decision) {
      const row = (await permissions.pendingOf(workspace, agent)).find((request) => request.id === id);
      if (row && isHandoverRow(row)) return handover.answer(workspace, row, decision);
      if (row?.gate) {
        const settled = await permissions.settle(workspace, row.id, decision === 'allow' ? 'allowed' : 'denied');
        if (!settled) throw new NotFoundError('Nothing is waiting for that answer.');
        return deps.orchestration().gateAnswered(workspace, settled, decision);
      }
      return sessions.answer(workspace, agent, id, decision);
    },
    async namer(workspace) {
      const members = (await store.getWorkspace(workspace))?.agents ?? [];
      return (id) => members.find((agent) => agent.id === id)?.name ?? id;
    },
    async recover() {
      for (const workspace of await store.listWorkspaces()) {
        for (const agent of workspace.agents) {
          const expired = await permissions.expireAll(workspace.id, agent.id);
          if (expired > 0) {
            await records.addError(workspace.id, agent.id, 'drums restarted while this waited for your answer, so the call never ran. Send a message to carry on.');
          }
          if (agent.status === 'running' || expired > 0) await records.patch(workspace.id, agent.id, { status: 'idle' });
          // A reopened agent closes when its turn ends; a restart ended it, unless it waits on the user.
          if (agent.reopened && !agent.closed && agent.status !== 'input' && (await permissions.pendingOf(workspace.id, agent.id)).length === 0) {
            await records.patch(workspace.id, agent.id, { closed: true, reopened: undefined, status: 'idle' });
            events.emit({ type: 'agent.closed', workspace: workspace.id, agent: agent.id });
          }
        }
      }
    },
    nudges: endOfTurn.counts,
    closeAll: sessions.closeAll,
  };
  return service;
}
