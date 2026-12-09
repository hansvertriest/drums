import type { Agent, AgentId, Answer, Artifact, HeldMessage, MapState, RepoName, VersionNumber } from '@drums/protocol';

/**
 * What sending to an agent does (spec §5.2): `held` until its turn ends while it runs, `resume`
 * a finished task agent on its task, `now` for one that waits on you or is free.
 */
export type Delivery = 'held' | 'resume' | 'now';

export function deliveryOf(agent: Pick<Agent, 'status' | 'task'>): Delivery {
  if (agent.status === 'running') return 'held';
  if (agent.status === 'input') return 'now';
  return agent.task ? 'resume' : 'now';
}

/** What the composer and the Send breakdown say about it. */
export const DELIVERY_TEXT: Record<Delivery, string> = {
  held: 'held until it stops',
  resume: 'resumes it',
  now: 'right away',
};

export interface SendItem {
  artifact: Artifact;
  version: VersionNumber;
  answers: Answer[];
}

/** One recipient's part of a Send, keyed by its default recipient. */
export interface SendGroup {
  /** The default recipient: the latest editor, or the Coder for code comments. */
  key: AgentId;
  /** Who gets it: the default, or the agent the user picked. */
  to: AgentId;
  changed: boolean;
  items: SendItem[];
  repos: Array<{ name: RepoName; comments: number }>;
}

export interface SendInput {
  artifacts: readonly Artifact[];
  pendingFor: (artifact: Artifact['id']) => Answer[];
  repos: MapState['repos'];
  /** Who code comments go to by default. */
  commentsTo: AgentId | undefined;
  held: readonly HeldMessage[];
  /** A default recipient mapped to the agent the user picked. */
  recipients: Readonly<Record<AgentId, AgentId>>;
}

/**
 * Pending answers grouped by the agent that posted the artifact's latest version, then the code
 * comments with the Coder, as the server routes them. What a held Send carries is on its way and
 * left out. Each group shows the recipient the user picked, if any.
 */
export function groupSend({ artifacts, pendingFor, repos, commentsTo, held, recipients }: SendInput): SendGroup[] {
  const heldVersions = new Set(held.flatMap((message) => (message.items ?? []).map(({ artifact, version }) => `${artifact}@${version}`)));
  const heldRepos = new Set(held.flatMap((message) => message.repos ?? []));
  const groups = new Map<AgentId, SendGroup>();
  const groupOf = (key: AgentId) => {
    let group = groups.get(key);
    if (!group) {
      const to = recipients[key] ?? key;
      groups.set(key, (group = { key, to, changed: to !== key, items: [], repos: [] }));
    }
    return group;
  };
  for (const artifact of artifacts) {
    const latest = artifact.versions.at(-1);
    const answers = pendingFor(artifact.id);
    if (!latest || answers.length === 0 || heldVersions.has(`${artifact.id}@${latest.version}`)) continue;
    groupOf(latest.by).items.push({ artifact, version: latest.version, answers });
  }
  const code = repos.filter((repo) => repo.pendingComments > 0 && !heldRepos.has(repo.name));
  if (code.length > 0 && commentsTo) groupOf(commentsTo).repos.push(...code.map((repo) => ({ name: repo.name, comments: repo.pendingComments })));
  return [...groups.values()];
}

/** How many answers and comments a Send would take. */
export const sendCount = (groups: readonly SendGroup[]) =>
  groups.reduce((total, group) => total + group.items.reduce((n, item) => n + item.answers.length, 0) + group.repos.reduce((n, repo) => n + repo.comments, 0), 0);
