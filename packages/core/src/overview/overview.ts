import type { Agent, AgentId, Artifact, WorkspaceId } from '@drums/protocol';
import { inCore, type BlockSource } from '../anatomy/block.js';
import type { ArtifactService } from '../artifacts/artifact-service.js';
import type { CodeService } from '../code/code-service.js';
import { designCounts, isModelAware, modelElements, modelLine, modelRuleBlocks, MODEL_BUILDING_RULES, MODEL_READING_RULES, MODEL_TAG_EXAMPLE } from '../code/model.js';
import type { CodeModel } from '../ports/code-model.js';
import { NotFoundError } from '../errors.js';
import type { WorkspaceStore } from '../ports/store.js';
import type { PostService } from '../posts/post-service.js';
import type { FeedEntry } from '../posts/feed.js';
import type { RoleRegistry } from '../roles/registry.js';
import type { RoleDefinition } from '../roles/role-definition.js';
import { escapeXml } from '../text/escape-xml.js';
import { blocksOff, isSwitchable } from '../told/switchable.js';
import { toldPart, type Told } from '../told/told.js';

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
  /** The rules under "working in the model", in blocks: the reading rule, the building ones for a role that writes code, then the reader's role rules. */
  modelRules?: readonly ModelRuleGroup[];
  /** Whether the reader has `model_element`: only then does the model section point to it. */
  modelElementTool?: boolean;
  /** For a reader that writes designs: where each repo's design goes. */
  designs?: Array<{ repo: string; path: string }>;
}

const clip = (text: string, length: number) => (text.length > length ? `${text.slice(0, length)}…` : text);

/** A bullet per line; a line of several lines (such as the tag example) keeps its lines indented under its bullet. */
const section = (title: string, lines: readonly string[]) =>
  lines.length > 0 ? [`  ${title}:`, ...lines.map((line) => `    - ${line.split('\n').join('\n      ')}`)] : [];

/** Q8 and D3: the repos that are model-aware or have a design (or one that does not read). */
const modelAwareRepos = (repos: ReadonlyArray<{ name: string; model?: CodeModel }>) =>
  repos.flatMap(({ name, model }) => (model && (isModelAware(model) || model.design || model.designError !== undefined) ? [{ name, model }] : []));

/** A line per id of each model-aware repo. */
function modelLines(aware: ReadonlyArray<{ name: string; model: CodeModel }>, modelElementTool: boolean): string[] {
  const pointer = modelElementTool ? '; model_element gives one in full' : '';
  return aware.flatMap(({ name, model }) =>
    section(`model of ${escapeXml(name)}/ (mechanics and entities${pointer})`, [
      ...(model.designError !== undefined ? [`design unreadable: ${escapeXml(model.designError)}`] : []),
      ...modelElements(model).map((element) => escapeXml(modelLine(element))),
      ...(model.design ? [designCounts(model.design)] : []),
    ]),
  );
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

/** A section of the overview: what it says, under the id switches and the record key on. */
interface OverviewSection {
  id: string;
  title: string;
  kind: 'overview' | 'model-rules';
  lines: string[];
}

/**
 * Spec §4.2: pointers, not content. Agents fetch the detail with their tools. Everything here was typed by someone else.
 * In parts, one per section: a section switched off in `off` is left out of the text and recorded as not sent.
 */
export function overviewParts(
  { goal, reader, agents, roles = [], rolesFor = 'handover', artifacts, posts, code, modelRules = [readingRules], modelElementTool = false, designs = [] }: OverviewData,
  off: ReadonlySet<string> = new Set(),
): Told {
  const nameOf = (id: AgentId) => escapeXml(agents.find((agent) => agent.id === id)?.name ?? id);
  const others = agents.filter((agent) => agent.id !== reader?.id && !agent.closed);
  const overview = (id: string, title: string, lines: string[]): OverviewSection => ({ id, title, kind: 'overview', lines });
  const aware = modelAwareRepos(code?.repos ?? []);
  const rules = aware.length > 0 ? modelRules.filter((group) => group.rules.length > 0) : [];
  const sentRules = rules.filter((group) => !off.has(group.id));
  const sections: OverviewSection[] = [
    overview('overview:goal', 'goal', [`  goal: ${escapeXml(clip(goal, GOAL_LENGTH))}`]),
    overview('overview:you', 'you', reader ? [`  you: ${escapeXml(reader.name)}`] : []),
    overview('overview:branch', 'branch', code ? [`  branch: ${escapeXml(code.branch)}`] : []),
    overview(
      'overview:repos',
      'repos',
      section(
        'repos (each a folder here)',
        (code?.repos ?? []).map(({ name, base, files, additions, deletions }) => `${escapeXml(name)}/, from ${escapeXml(base)}: ${files} files changed, +${additions} -${deletions}`),
      ),
    ),
    overview('overview:model', 'model of each repo', modelLines(aware, modelElementTool)),
    // The rules go under one heading, which goes with the first of them that is sent.
    ...rules.map((group): OverviewSection => {
      const lines = section('working in the model', group.rules).slice(1);
      return { id: group.id, title: group.title, kind: 'model-rules', lines: group === sentRules[0] ? ['  working in the model:', ...lines] : lines };
    }),
    overview('overview:designs', 'designs', section('designs (write each repo\'s dyffle.design.json here, never in a worktree)', designs.map(({ repo, path }) => `${escapeXml(repo)}/: ${escapeXml(path)}`))),
    overview('overview:agents', 'other agents', section('other agents', others.map((agent) => `${escapeXml(agent.name)} (${escapeXml(agent.role)}), ${agent.status}`))),
    overview('overview:roles', 'roles', section(rolesFor === 'delegate' ? 'roles you can delegate to' : 'roles you can hand over to', roles.map(({ id, summary }) => `${escapeXml(id)}: ${escapeXml(summary)}`))),
    overview(
      'overview:artifacts',
      'artifacts',
      section(
        'artifacts',
        artifacts.flatMap(({ id, title, versions }) => {
          const latest = versions.at(-1);
          return latest ? [`${id} "${escapeXml(title)}", v${latest.version} by ${nameOf(latest.by)}`] : [];
        }),
      ),
    ),
    overview(
      'overview:posts',
      'recent posts',
      section(
        'recent posts',
        posts.map(({ seq, by, title, artifact, version }) => {
          const pointer = artifact ? ` (${artifact} v${version})` : '';
          return `#${seq} ${escapeXml(by)}: "${escapeXml(title)}"${pointer}`;
        }),
      ),
    ),
  ].filter((entry) => entry.lines.length > 0);
  const sent = (entry: OverviewSection) => !isSwitchable(entry.id) || !off.has(entry.id);
  return {
    text: ['<drums-workspace>', ...sections.filter(sent).flatMap((entry) => entry.lines), '</drums-workspace>'].join('\n'),
    parts: sections.map((entry) => toldPart({ id: entry.id, title: entry.title, kind: entry.kind, text: entry.lines.join('\n'), sent: sent(entry), switchable: isSwitchable(entry.id) })),
  };
}

export const formatOverview = (data: OverviewData, off?: ReadonlySet<string>): string => overviewParts(data, off).text;

/** A block of the model rules, under its id in `modelRuleBlocks`. */
export interface ModelRuleGroup extends BlockSource {
  rules: readonly string[];
}

const readingRules: ModelRuleGroup = { ...modelRuleBlocks.reading, rules: MODEL_READING_RULES };

/**
 * D3: every role reads the model first; a role that writes code (`needsRepo`) also gets the building rules and the
 * tag example; its own rules follow. An orchestrating role builds nothing, so only its own. In blocks, so the
 * overview can record and switch each.
 */
export function modelRuleGroupsFor(role?: Pick<RoleDefinition, 'orchestrates' | 'needsRepo' | 'modelRules'>): ModelRuleGroup[] {
  const own = role?.modelRules?.length ? [{ ...modelRuleBlocks.role, rules: role.modelRules }] : [];
  if (role?.orchestrates) return own;
  const building = role?.needsRepo
    ? [
        { ...modelRuleBlocks.building, rules: MODEL_BUILDING_RULES.filter((rule) => rule !== MODEL_TAG_EXAMPLE) },
        { ...modelRuleBlocks.tagExample, rules: [MODEL_TAG_EXAMPLE] },
      ]
    : [];
  return [readingRules, ...building, ...own];
}

/** The model rules a role gets, as one list. */
export const modelRulesFor = (role?: Pick<RoleDefinition, 'orchestrates' | 'needsRepo' | 'modelRules'>): readonly string[] => modelRuleGroupsFor(role).flatMap((group) => group.rules);

export interface OverviewDeps {
  store: Pick<WorkspaceStore, 'getWorkspace'>;
  artifacts: ArtifactService;
  posts: PostService;
  roles: Pick<RoleRegistry, 'list' | 'get'>;
  code(): Pick<CodeService, 'mapState' | 'models' | 'design'>;
}

/** The overview as it stands now, for the agent `reader`, or for the role picker if there is no agent yet. */
export async function workspaceOverview(deps: OverviewDeps, id: WorkspaceId, reader?: AgentId): Promise<string> {
  return (await workspaceOverviewParts(deps, id, reader)).text;
}

/** The overview in parts, leaving out what the workspace switched off. */
export async function workspaceOverviewParts({ store, artifacts, posts, roles, code }: OverviewDeps, id: WorkspaceId, reader?: AgentId): Promise<Told> {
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
  return overviewParts({
    // A workspace opened by name and not orchestrated may have no goal: its name says what it is for.
    goal: workspace.goal || (workspace.title ?? ''),
    ...(self ? { reader: self, ...readerRoles } : {}),
    modelRules: modelRuleGroupsFor(role),
    modelElementTool: role?.tools.includes('model_element') ?? false,
    designs,
    agents: workspace.agents,
    artifacts: artifactViews.filter((artifact) => !artifact.archived),
    posts: feed.posts.slice(-RECENT_POSTS),
    ...(workspace.branch && map ? { code: { branch: workspace.branch, repos: map.repos.map((repo) => ({ ...repo, model: modelOf(repo.name) })) } } : {}),
  }, blocksOff(workspace));
}
