import type { Agent, AgentId, Artifact, WorkspaceId } from '@drums/protocol';
import type { ArtifactService } from '../artifacts/artifact-service.js';
import type { CodeService } from '../code/code-service.js';
import { designCounts, isModelAware, modelElements, modelLine, MODEL_RULES } from '../code/model.js';
import type { CodeModel } from '../ports/code-model.js';
import { NotFoundError } from '../errors.js';
import type { WorkspaceStore } from '../ports/store.js';
import type { PostService } from '../posts/post-service.js';
import type { FeedEntry } from '../posts/feed.js';
import type { RoleRegistry } from '../roles/registry.js';
import { escapeXml } from '../text/escape-xml.js';

const RECENT_POSTS = 5;
const GOAL_LENGTH = 500;

export interface OverviewData {
  goal: string;
  /** Who reads it. Absent when the agent doesn't exist yet: the role picker gets the overview too. */
  reader?: Agent;
  agents: Agent[];
  /** The roles the reader can hand over or delegate to. Only for a reader: tool descriptions are static, so it learns them here. */
  roles?: Array<{ id: string; summary: string }>;
  /** Whether those roles are for `handover` (peer workspaces) or `delegate` (the orchestrator). */
  rolesFor?: 'handover' | 'delegate';
  artifacts: Artifact[];
  posts: FeedEntry[];
  /** On code: the branch and how far it got. */
  code?: { branch: string; repos: Array<{ name: string; base: string; files: number; additions: number; deletions: number; model?: CodeModel }> };
}

const clip = (text: string, length: number) => (text.length > length ? `${text.slice(0, length)}…` : text);

const section = (title: string, lines: string[]) => (lines.length > 0 ? [`  ${title}:`, ...lines.map((line) => `    - ${line}`)] : []);

/** Q8 and D3: a line per id of each model-aware repo, then the rules once. Nothing for untagged repos. */
function modelSections(repos: ReadonlyArray<{ name: string; model?: CodeModel }>): string[] {
  const aware = repos.flatMap(({ name, model }) => (model && isModelAware(model) ? [{ name, model }] : []));
  if (aware.length === 0) return [];
  return [
    ...aware.flatMap(({ name, model }) =>
      section(`model of ${escapeXml(name)}/ (tagged mechanics and entities; model_element gives one in full)`, [
        ...modelElements(model).map((element) => escapeXml(modelLine(element))),
        ...(model.design ? [designCounts(model.design)] : []),
      ]),
    ),
    ...section('working in the model', MODEL_RULES),
  ];
}

/** Spec §4.2: pointers, not content. Agents fetch the detail with their tools. Everything here was typed by someone else. */
export function formatOverview({ goal, reader, agents, roles = [], rolesFor = 'handover', artifacts, posts, code }: OverviewData): string {
  const nameOf = (id: AgentId) => escapeXml(agents.find((agent) => agent.id === id)?.name ?? id);
  const others = agents.filter((agent) => agent.id !== reader?.id && !agent.closed);
  return [
    '<drums-workspace>',
    `  goal: ${escapeXml(clip(goal, GOAL_LENGTH))}`,
    ...(reader ? [`  you: ${escapeXml(reader.name)}`] : []),
    ...(code ? [`  branch: ${escapeXml(code.branch)}`] : []),
    ...section(
      'repos (each a folder here)',
      (code?.repos ?? []).map(
        ({ name, base, files, additions, deletions }) => `${escapeXml(name)}/, from ${escapeXml(base)}: ${files} files changed, +${additions} -${deletions}`,
      ),
    ),
    ...modelSections(code?.repos ?? []),
    ...section('other agents', others.map((agent) => `${escapeXml(agent.name)} (${escapeXml(agent.role)}), ${agent.status}`)),
    ...section(rolesFor === 'delegate' ? 'roles you can delegate to' : 'roles you can hand over to', roles.map(({ id, summary }) => `${escapeXml(id)}: ${escapeXml(summary)}`)),
    ...section(
      'artifacts',
      artifacts.flatMap(({ id, title, versions }) => {
        const latest = versions.at(-1);
        return latest ? [`${id} "${escapeXml(title)}", v${latest.version} by ${nameOf(latest.by)}`] : [];
      }),
    ),
    ...section(
      'recent posts',
      posts.map(({ seq, by, title, artifact, version }) => {
        const pointer = artifact ? ` (${artifact} v${version})` : '';
        return `#${seq} ${escapeXml(by)}: "${escapeXml(title)}"${pointer}`;
      }),
    ),
    '</drums-workspace>',
  ].join('\n');
}

export interface OverviewDeps {
  store: Pick<WorkspaceStore, 'getWorkspace'>;
  artifacts: ArtifactService;
  posts: PostService;
  roles: Pick<RoleRegistry, 'list' | 'get'>;
  code(): Pick<CodeService, 'mapState' | 'models'>;
}

/** The overview as it stands now, for the agent `reader`, or for the role picker if there is no agent yet. */
export async function workspaceOverview({ store, artifacts, posts, roles, code }: OverviewDeps, id: WorkspaceId, reader?: AgentId): Promise<string> {
  const workspace = await store.getWorkspace(id);
  if (!workspace) throw new NotFoundError(`No workspace ${id}.`);
  const [artifactViews, feed] = await Promise.all([artifacts.list(id), posts.feed(id, reader ?? '')]);
  const self = workspace.agents.find((agent) => agent.id === reader);
  const [map, models] = workspace.branch ? await Promise.all([code().mapState(id), code().models(id)]) : [];
  const modelOf = (repo: string) => models?.find((entry) => entry.repo === repo)?.model;
  const usable = roles.list().filter((role) => !role.orchestrates && (!role.needsRepo || workspace.repos.length > 0));
  // In an orchestrated workspace only the orchestrator passes work on, by delegating; its sub-agents report back instead.
  const orchestrated = workspace.mode === 'orchestrated';
  const delegates = orchestrated && self !== undefined && roles.get(self.role).orchestrates === true;
  const readerRoles = orchestrated && !delegates ? {} : { roles: usable, rolesFor: delegates ? ('delegate' as const) : ('handover' as const) };
  return formatOverview({
    goal: workspace.goal,
    ...(self ? { reader: self, ...readerRoles } : {}),
    agents: workspace.agents,
    artifacts: artifactViews.filter((artifact) => !artifact.archived),
    posts: feed.posts.slice(-RECENT_POSTS),
    ...(workspace.branch && map ? { code: { branch: workspace.branch, repos: map.repos.map((repo) => ({ ...repo, model: modelOf(repo.name) })) } } : {}),
  });
}
