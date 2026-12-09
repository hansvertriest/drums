import type { Agent, AgentId, ArtifactId, PermissionRequest, Post, RepoName, Task, TaskId } from '@drums/protocol';
import type { SendGroup } from './send';

/** One thing in "Needs you" (spec §2), with where clicking it goes. */
export type InboxItem =
  | { kind: 'gate' | 'permission'; key: string; agent: AgentId; task?: TaskId | undefined; request: PermissionRequest }
  | { kind: 'question'; key: string; agent: AgentId; task?: TaskId | undefined; text: string | undefined; artifact?: ArtifactId | undefined }
  | { kind: 'answers'; key: string; agent: AgentId; task?: TaskId | undefined; artifact: ArtifactId; title: string; count: number }
  | { kind: 'comments'; key: string; agent: AgentId; task?: TaskId | undefined; repo: RepoName; count: number };

export interface InboxInput {
  /** The open agents. */
  agents: readonly Agent[];
  tasks: readonly Task[];
  permissions: readonly PermissionRequest[];
  posts: readonly Post[];
  /** What Send would take, from `groupSend`. */
  send: readonly SendGroup[];
}

/**
 * Gates and permission rows waiting for an answer, then agents that asked the user a question
 * (on `input`). A task agent's `request_input` goes to the agent that delegated its task: the task
 * waits and the agent ends in `review`, and none of that is for the user. Then what Send hasn't taken yet: each answered artifact and each
 * repo with line comments. A question shows the agent's latest note (its message, which for `request_input` holds the question, else its title) and the artifact it edited last.
 */
export function collectInbox({ agents, tasks, permissions, posts, send }: InboxInput): InboxItem[] {
  const open = new Map(agents.map((agent) => [agent.id, agent]));
  const taskOf = (agent: AgentId) => open.get(agent)?.task ?? tasks.find((task) => task.agent === agent)?.id;
  const items: InboxItem[] = [];

  const asking = new Set<AgentId>();
  for (const request of permissions) {
    if (request.status !== 'pending' || !open.has(request.agent)) continue;
    asking.add(request.agent);
    items.push({ kind: request.gate ? 'gate' : 'permission', key: `r:${request.id}`, agent: request.agent, task: taskOf(request.agent), request });
  }

  for (const agent of agents) {
    if (asking.has(agent.id) || agent.status !== 'input') continue;
    let note: string | undefined;
    let artifact: ArtifactId | undefined;
    for (const post of posts) {
      if (post.agent !== agent.id) continue;
      if (post.kind === 'note') note = post.message || post.title;
      if (post.kind === 'version') artifact = post.artifact;
    }
    items.push({ kind: 'question', key: `q:${agent.id}`, agent: agent.id, task: taskOf(agent.id), text: note, artifact });
  }

  for (const group of send) {
    for (const item of group.items) {
      const count = item.answers.length;
      items.push({ kind: 'answers', key: `a:${item.artifact.id}`, agent: group.to, task: taskOf(group.key), artifact: item.artifact.id, title: item.artifact.title, count });
    }
    for (const repo of group.repos) {
      items.push({ kind: 'comments', key: `c:${repo.name}`, agent: group.to, task: taskOf(group.key), repo: repo.name, count: repo.comments });
    }
  }
  return items;
}
