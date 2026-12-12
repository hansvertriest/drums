import type { Agent, AgentId, Artifact, WorkspaceId } from '@drums/protocol';
import { inCore, type BlockSource } from '../anatomy/block.js';
import type { ArtifactService } from '../artifacts/artifact-service.js';
import type { CodeService } from '../code/code-service.js';
import { designCounts, isModelAware, modelElements, modelLine, MODEL_BUILDING_RULES, MODEL_READING_RULES } from '../code/model.js';
import type { CodeModel } from '../ports/code-model.js';
import { NotFoundError } from '../errors.js';
import type { WorkspaceStore } from '../ports/store.js';
import type { PostService } from '../posts/post-service.js';
import type { FeedEntry } from '../posts/feed.js';
import type { RoleRegistry } from '../roles/registry.js';
import type { RoleDefinition } from '../roles/role-definition.js';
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
  /** The rules under "working in the model": the reading rule, the building ones for a role that writes code, then the reader's role rules. */
  modelRules?: readonly string[];
  /** Whether the reader has `model_element`: only then does the model section point to it. */
  modelElementTool?: boolean;
  /** For a reader that writes designs: where each repo's design goes. */
  designs?: Array<{ repo: string; path: string }>;
}

const clip = (text: string, length: number) => (text.length > length ? `${text.slice(0, length)}…` : text);

/** A bullet per line; a line of several lines (such as the tag example) keeps its lines indented under its bullet. */
const section = (title: string, lines: readonly string[]) =>
  lines.length > 0 ? [`  ${title}:`, ...lines.map((line) => `    - ${line.split('\n').join('\n      ')}`)] : [];

/**
 * Q8 and D3: a line per id of each repo that is model-aware or has a design (or one that does not read), then the rules once.
 * Nothing for a repo with neither.
 */
function modelSections(repos: ReadonlyArray<{ name: string; model?: CodeModel }>, rules: readonly string[], modelElementTool: boolean): string[] {
  const aware = repos.flatMap(({ name, model }) => (model && (isModelAware(model) || model.design || model.designError !== undefined) ? [{ name, model }] : []));
  if (aware.length === 0) return [];
  const pointer = modelElementTool ? '; model_element gives one in full' : '';
  return [
    ...aware.flatMap(({ name, model }) =>
      section(`model of ${escapeXml(name)}/ (mechanics and entities${pointer})`, [
        ...(model.designError !== undefined ? [`design unreadable: ${escapeXml(model.designError)}`] : []),
        ...modelElements(model).map((element) => escapeXml(modelLine(element))),
        ...(model.design ? [designCounts(model.design)] : []),
      ]),
    ),
    ...section('working in the model', rules),
  ];
}

/** The overview's rules section as the agent reads it, for the anatomy. */
export const modelRulesText = (rules: readonly string[]) => section('working in the model', rules).join('\n');

export const overviewBlock: BlockSource = { id: 'overview', title: 'Overview <drums-workspace>', source: inCore('overview/overview.ts', 'formatOverview') };

/** The overview's sections in order, for the anatomy. `role` says which readers get one, `needsModel` that it needs a repo with a model. */
export const overviewSections: ReadonlyArray<{ id: string; title: string; when: string; role?: (role: Pick<RoleDefinition, 'writesDesigns'>) => boolean; needsModel?: boolean }> = [
  { id: 'overview:goal', title: 'goal', when: 'always, up to 500 characters' },
  { id: 'overview:you', title: 'you', when: 'always: the agent\'s own name' },
  { id: 'overview:branch', title: 'branch', when: 'a workspace with repos' },
  { id: 'overview:repos', title: 'repos', when: 'a workspace with repos: each with its base and how far the branch got' },
  { id: 'overview:model', title: 'model of each repo', when: 'a repo with tags or a design: a line per mechanic and entity', needsModel: true },
  { id: 'overview:designs', title: 'designs', when: 'roles that write designs: where each repo\'s dyffle.design.json goes', role: (role) => role.writesDesigns === true },
  { id: 'overview:agents', title: 'other agents', when: 'always: name, role and status' },
  { id: 'overview:roles', title: 'roles you can hand over or delegate to', when: 'not for agents started by a task in an orchestrated workspace' },
  { id: 'overview:artifacts', title: 'artifacts', when: 'always: id, title, latest version and who posted it' },
  { id: 'overview:posts', title: 'recent posts', when: `always: the last ${RECENT_POSTS}` },
];

/** Spec §4.2: pointers, not content. Agents fetch the detail with their tools. Everything here was typed by someone else. */
export function formatOverview({ goal, reader, agents, roles = [], rolesFor = 'handover', artifacts, posts, code, modelRules = MODEL_READING_RULES, modelElementTool = false, designs = [] }: OverviewData): string {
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
    ...modelSections(code?.repos ?? [], modelRules, modelElementTool),
    ...section(
      'designs (write each repo\'s dyffle.design.json here, never in a worktree)',
      designs.map(({ repo, path }) => `${escapeXml(repo)}/: ${escapeXml(path)}`),
    ),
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

/**
 * D3: every role reads the model first; a role that writes code (`needsRepo`) also gets the building rules;
 * its own rules follow. An orchestrating role builds nothing, so only its own.
 */
export function modelRulesFor(role?: Pick<RoleDefinition, 'orchestrates' | 'needsRepo' | 'modelRules'>): readonly string[] {
  if (role?.orchestrates) return role.modelRules ?? [];
  return [...MODEL_READING_RULES, ...(role?.needsRepo ? MODEL_BUILDING_RULES : []), ...(role?.modelRules ?? [])];
}

export interface OverviewDeps {
  store: Pick<WorkspaceStore, 'getWorkspace'>;
  artifacts: ArtifactService;
  posts: PostService;
  roles: Pick<RoleRegistry, 'list' | 'get'>;
  code(): Pick<CodeService, 'mapState' | 'models' | 'design'>;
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
  const role = self ? roles.get(self.role) : undefined;
  const designs = role?.writesDesigns && map ? map.repos.map(({ name }) => ({ repo: name, path: code().design(id, name) })) : [];
  return formatOverview({
    goal: workspace.goal,
    ...(self ? { reader: self, ...readerRoles } : {}),
    modelRules: modelRulesFor(role),
    modelElementTool: role?.tools.includes('model_element') ?? false,
    designs,
    agents: workspace.agents,
    artifacts: artifactViews.filter((artifact) => !artifact.archived),
    posts: feed.posts.slice(-RECENT_POSTS),
    ...(workspace.branch && map ? { code: { branch: workspace.branch, repos: map.repos.map((repo) => ({ ...repo, model: modelOf(repo.name) })) } } : {}),
  });
}
