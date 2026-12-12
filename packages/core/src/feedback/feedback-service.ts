import type { AgentId, AnswerSet, Answer, ArtifactId, HeldMessage, SendFeedbackResponse, VersionNumber, WorkspaceId } from '@drums/protocol';
import type { ArtifactService } from '../artifacts/artifact-service.js';
import type { AgentService } from '../agents/agent-service.js';
import type { CodeService } from '../code/code-service.js';
import { ConflictError, InvalidError, NotFoundError } from '../errors.js';
import type { EventBus } from '../events/event-bus.js';
import type { Clock } from '../ports/clock.js';
import type { ArtifactStore, WorkspaceStore } from '../ports/store.js';
import type { PostService } from '../posts/post-service.js';
import type { RoleRegistry } from '../roles/registry.js';
import { toldWrapper } from '../told/told.js';
import { feedbackMessage, formatFeedback, type CodeFeedback, type FeedbackGroup } from './format.js';

export interface FeedbackService {
  saveAnswers(workspace: WorkspaceId, artifact: ArtifactId, version: VersionNumber, answers: Answer[]): Promise<AnswerSet>;
  /** The latest version's answers per artifact, pending or sent. */
  latestAnswers(workspace: WorkspaceId): Promise<AnswerSet[]>;
  /** What was answered on one version, for showing it again. */
  answersFor(workspace: WorkspaceId, artifact: ArtifactId, version: VersionNumber): Promise<Answer[]>;
  /**
   * Routes pending answers to the agents that posted the latest versions, and code comments to
   * the first open agent that works on repos, unless `recipients` maps that default to another agent.
   * The groups of the defaults in `skip` stay pending. The overall note goes to the first of them.
   * With nothing else the note goes to `to`, or else the first agent. A group for an agent that runs is held until its turn ends (spec §5.2).
   */
  send(
    workspace: WorkspaceId,
    input?: {
      overall?: string | undefined;
      to?: AgentId | undefined;
      recipients?: Record<AgentId, AgentId> | undefined;
      skip?: readonly AgentId[] | undefined;
    },
  ): Promise<SendFeedbackResponse>;
  /** Who code comments go to right now (spec §5.2). */
  codeRecipient(workspace: WorkspaceId): Promise<AgentId | undefined>;
  /** Unsent answers follow the artifact to its new version; the bridge drops those whose control is gone. */
  carryOver(workspace: WorkspaceId, artifact: ArtifactId, previous: VersionNumber, next: VersionNumber): Promise<void>;
  /**
   * After a restart the held Send groups are gone, and with them answers left on a version that is no longer
   * the latest: those follow the artifact to its latest version, pending again.
   */
  recover(): Promise<void>;
}

export interface FeedbackServiceDeps {
  store: ArtifactStore & Pick<WorkspaceStore, 'getWorkspace' | 'listWorkspaces'>;
  events: EventBus;
  clock: Clock;
  artifacts: ArtifactService;
  posts: PostService;
  /** Supplied lazily: artifacts call `carryOver`, and agents hold artifacts. */
  agents: () => Pick<AgentService, 'checkOpen' | 'dispatch' | 'held' | 'resetHandovers'>;
  code: () => Pick<CodeService, 'pendingReviews' | 'markDelivered'>;
  roles: RoleRegistry;
}

interface Delivery {
  items: FeedbackGroup[];
  code: Array<CodeFeedback & { marks: string[] }>;
}

/** Each default recipient's group goes to the agent the user picked instead; groups that meet are merged, in order. */
const reroute = (defaults: Map<AgentId, Delivery>, chosen: Record<AgentId, AgentId>) => {
  const groups = new Map<AgentId, Delivery>();
  for (const [agent, { items, code }] of defaults) {
    const to = chosen[agent] ?? agent;
    const group = groups.get(to) ?? { items: [], code: [] };
    group.items.push(...items);
    group.code.push(...code);
    groups.set(to, group);
  }
  return groups;
};

const isPending = (set: AnswerSet | undefined): set is AnswerSet =>
  set !== undefined && set.sentAt === undefined && set.answers.length > 0;

/** A held Send group's answers and comments are on their way: no second Send takes them, and no new version carries them over. */
const heldParts = (held: readonly HeldMessage[]) => ({
  versions: new Set(held.flatMap((message) => (message.items ?? []).map(({ artifact, version }) => `${artifact}@${version}`))),
  repos: new Set(held.flatMap((message) => message.repos ?? [])),
});

export function createFeedbackService(deps: FeedbackServiceDeps): FeedbackService {
  const { store, events, clock, artifacts, posts, roles } = deps;

  const save = async (workspace: WorkspaceId, set: AnswerSet) => {
    await store.saveAnswers(workspace, set);
    events.emit({ type: 'answers.changed', workspace, artifact: set.artifact, set });
  };

  const latestAnswers: FeedbackService['latestAnswers'] = async (workspace) => {
    const sets = await Promise.all(
      (await artifacts.list(workspace)).map(async (artifact) => {
        const latest = artifact.versions.at(-1);
        return latest && store.getAnswers(workspace, artifact.id, latest.version);
      }),
    );
    return sets.filter((set) => set !== undefined);
  };

  /**
   * Answers that missed `carryOver` because they were held follow the artifact to its latest version: merged under
   * what was answered there since, and left alone if that went already. Run in `artifacts.exclusive`.
   */
  const carryToLatest = async (workspace: WorkspaceId, artifact: ArtifactId, version: VersionNumber) => {
    const latest = (await artifacts.get(workspace, artifact)).versions.at(-1)?.version;
    const set = await store.getAnswers(workspace, artifact, version);
    if (latest === undefined || latest === version || !isPending(set)) return;
    const there = await store.getAnswers(workspace, artifact, latest);
    if (there?.sentAt) return;
    const newer = new Set((there?.answers ?? []).map((answer) => answer.name));
    const answers = [...set.answers.filter((answer) => !newer.has(answer.name)), ...(there?.answers ?? [])];
    await save(workspace, { artifact, version: latest, answers });
  };

  /** Pending groups per recipient, in artifact order. */
  const collect = async (workspace: WorkspaceId, held: Set<string>) => {
    const groups = new Map<AgentId, Delivery>();
    for (const artifact of await artifacts.list(workspace)) {
      const latest = artifact.versions.at(-1);
      const set = latest && (await store.getAnswers(workspace, artifact.id, latest.version));
      if (!latest || !isPending(set) || held.has(`${artifact.id}@${latest.version}`)) continue;
      const group = { artifact: artifact.id, title: artifact.title, version: latest.version, answers: set.answers };
      const delivery = groups.get(latest.by) ?? { items: [], code: [] };
      delivery.items.push(group);
      groups.set(latest.by, delivery);
    }
    return groups;
  };

  /** Spec §5.2: the agent whose role works on repos, an open one first. */
  const codeRecipient = async (workspace: WorkspaceId): Promise<AgentId | undefined> => {
    const members = (await store.getWorkspace(workspace))?.agents ?? [];
    const coders = members.filter((agent) => roles.get(agent.role).needsRepo);
    return (coders.find((agent) => !agent.closed) ?? coders[0] ?? members[0])?.id;
  };

  const collectCode = async (workspace: WorkspaceId, groups: Map<AgentId, Delivery>, held: Set<string>) => {
    // A repo with comments held is left until they went: its pending review would repeat them.
    const reviews = (await deps.code().pendingReviews(workspace)).filter((review) => !held.has(review.repo));
    const recipient = reviews.length > 0 ? await codeRecipient(workspace) : undefined;
    if (!recipient) return;
    const delivery = groups.get(recipient) ?? { items: [], code: [] };
    delivery.code.push(...reviews);
    groups.set(recipient, delivery);
  };

  /** The group went: its thread entry, and its answers and comments marked sent. */
  const delivered = async (workspace: WorkspaceId, agent: AgentId, items: FeedbackGroup[], overall: string | undefined, code: Delivery['code']) => {
    await posts.add(workspace, agent, {
      kind: 'feedback',
      items,
      ...(overall ? { overall } : {}),
      ...(code.length > 0 ? { code: code.map(({ repo, comments, markdown }) => ({ repo, comments, markdown })) } : {}),
    });
    const sentAt = clock.now().toISOString();
    for (const { artifact, version, answers } of items) await save(workspace, { artifact, version, answers, sentAt });
    for (const { repo, marks } of code) {
      await deps.code().markDelivered(workspace, repo, marks);
      events.emit({ type: 'map.changed', workspace, repo, aspect: 'review' });
    }
  };

  return {
    saveAnswers: (workspace, id, version, answers) =>
      // In turn with new versions: answers saved on one that was just replaced would miss `carryOver`.
      artifacts.exclusive(workspace, async () => {
        const artifact = await artifacts.get(workspace, id);
        const latest = artifact.versions.at(-1)?.version;
        if (!artifact.versions.some((v) => v.version === version)) throw new NotFoundError(`Artifact ${id} has no version ${version}.`);
        if (version !== latest) throw new ConflictError(`Version ${version} is read-only: version ${latest} is the latest.`);
        const set: AnswerSet = { artifact: id, version, answers };
        await save(workspace, set);
        return set;
      }),
    latestAnswers,
    codeRecipient,
    answersFor: async (workspace, artifact, version) => (await store.getAnswers(workspace, artifact, version))?.answers ?? [],
    send: (workspace, { overall, to, recipients: chosen = {}, skip = [] } = {}) =>
      // In turn with new versions: the author must still be the latest when the answers go, and
      // a version posted meanwhile must not carry over answers that are just being sent.
      artifacts.exclusive(workspace, async () => {
        const agents = deps.agents();
        const held = heldParts(agents.held(workspace));
        const defaults = await collect(workspace, held.versions);
        await collectCode(workspace, defaults, held.repos);
        for (const agent of skip) defaults.delete(agent);
        if (defaults.size === 0 && overall) {
          const fallback = to ?? (await store.getWorkspace(workspace))?.agents.find((agent) => !agent.closed)?.id;
          if (fallback) defaults.set(fallback, { items: [], code: [] });
        }
        if (defaults.size === 0) throw new InvalidError('Nothing to send.');
        const groups = reroute(defaults, chosen);
        const recipients = [...groups.keys()];
        await agents.checkOpen(workspace, recipients);
        await agents.resetHandovers(workspace);

        const heldFor: AgentId[] = [];
        let remaining = overall;
        for (const [agent, { items, code }] of groups) {
          const note = remaining;
          remaining = undefined;
          const result = await agents.dispatch(workspace, agent, {
            text: toldWrapper(feedbackMessage, formatFeedback(items, note, code)),
            shown: {
              kind: 'feedback',
              ...(note ? { text: note } : {}),
              ...(items.length > 0 ? { items: items.map(({ artifact, version }) => ({ artifact, version })) } : {}),
              ...(code.length > 0 ? { repos: code.map(({ repo }) => repo) } : {}),
            },
            after: () => delivered(workspace, agent, items, note, code),
            // Not awaited: it may be released inside this `exclusive`, when its delivery fails.
            released: async () =>
              void artifacts
                .exclusive(workspace, async () => {
                  for (const { artifact, version } of items) await carryToLatest(workspace, artifact, version);
                })
                .catch(() => undefined),
          });
          if (result === 'failed') throw new ConflictError('The agent could not be reached.');
          if (result === 'held') heldFor.push(agent);
        }
        return { recipients, held: heldFor };
      }),
    async carryOver(workspace, artifact, previous, next) {
      const set = await store.getAnswers(workspace, artifact, previous);
      if (isPending(set) && !heldParts(deps.agents().held(workspace)).versions.has(`${artifact}@${previous}`)) await save(workspace, { ...set, version: next });
    },
    async recover() {
      for (const { id: workspace } of await store.listWorkspaces()) {
        await artifacts.exclusive(workspace, async () => {
          for (const artifact of await artifacts.list(workspace)) {
            // The newest version with answers: an older one than the latest only if they missed `carryOver`.
            for (const { version } of [...artifact.versions].reverse()) {
              if (!(await store.getAnswers(workspace, artifact.id, version))) continue;
              await carryToLatest(workspace, artifact.id, version);
              break;
            }
          }
        });
      }
    },
  };
}
