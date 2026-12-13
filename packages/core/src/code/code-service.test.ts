import { describe, expect, it } from 'vitest';
import { createHarness } from '../testing/harness.js';
import type { CodeModel } from '../ports/code-model.js';
import { workspaceOverview } from '../overview/overview.js';
import { createRoleRegistry } from '../roles/registry.js';
import { MODEL_BUILDING_RULES, MODEL_READING_RULES, MODEL_TAG_EXAMPLE, modelLine } from './model.js';

const repos = [
  { name: 'api', base: 'main' },
  { name: 'web', base: 'dev' },
];

async function codeWorkspace(harness = createHarness(), requested = repos) {
  const state = await harness.services.workspaces.create({ goal: 'Add paging', repos: requested });
  return { harness, ws: state.workspace.id, agent: state.workspace.agents[0]!.id, state };
}

describe('attaching repos', () => {
  it('adds a worktree per repo on one branch, then opens a session per worktree with its base', async () => {
    const { harness, ws, state } = await codeWorkspace();
    const { worktrees, sessions } = harness.code.state;
    expect(worktrees.map((w) => [w.repo, w.path, w.branch, w.base])).toEqual([
      ['/repos/api', `/workspaces/${ws}/api`, 'drums/add-paging', 'main'],
      ['/repos/web', `/workspaces/${ws}/web`, 'drums/add-paging', 'dev'],
    ]);
    expect(sessions.map((s) => [s.request.worktree, s.request.baseRef])).toEqual([
      [`/workspaces/${ws}/api`, 'main'],
      [`/workspaces/${ws}/web`, 'dev'],
    ]);
    expect(state.workspace.branch).toBe('drums/add-paging');
    expect(sessions[0]!.request.viewerUrl).toBe(`http://drums/map/${ws}/api/`);
    expect(sessions.map((s) => s.request.design)).toEqual([`/workspaces/${ws}/designs/api.dyffle.design.json`, `/workspaces/${ws}/designs/web.dyffle.design.json`]);
  });

  it('starts a role that needs a repo, chosen by data, and shows the map, which has no versions of its own', async () => {
    const { state, harness } = await codeWorkspace();
    expect(state.workspace.agents.map((a) => a.role)).toEqual(['coder']);
    expect(harness.backend.last().options.access).toBe('shell-and-files');
    expect(state.artifacts.map((a) => [a.kind, a.versions.length])).toEqual([['branch-map', 0]]);
  });

  it('uses the branch it is given', async () => {
    const harness = createHarness();
    const { workspace } = await harness.services.workspaces.create({ goal: 'x', repos: repos.slice(0, 1), branch: 'hans/x' });
    expect(workspace.branch).toBe('hans/x');
  });

  it('moves a branch it names itself to the next free one when any picked repo has it', async () => {
    const harness = createHarness();
    await harness.services.workspaces.create({ goal: 'Add paging', repos: repos.slice(1) });
    await harness.services.workspaces.create({ goal: 'Add paging', repos: repos.slice(1) });
    const { workspace } = await harness.services.workspaces.create({ goal: 'Add paging', repos });
    expect(workspace.branch).toBe('drums/add-paging-3');
    expect(harness.code.state.worktrees.slice(-2).map((w) => w.branch)).toEqual(['drums/add-paging-3', 'drums/add-paging-3']);
  });

  it('refuses a typed branch that exists in a picked repo, and reuses nothing', async () => {
    const harness = createHarness();
    await harness.services.workspaces.create({ goal: 'x', repos: repos.slice(1), branch: 'hans/x' });
    const before = harness.code.state.worktrees.length;
    await expect(harness.services.workspaces.create({ goal: 'y', repos, branch: 'hans/x' })).rejects.toThrow('The branch hans/x already exists in web.');
    expect(harness.code.state.worktrees).toHaveLength(before);
    expect(await harness.services.workspaces.list()).toHaveLength(1);
  });

  it('removes what it added when a later repo fails, and leaves no workspace', async () => {
    const harness = createHarness();
    harness.code.state.failAdd = 'web';
    await expect(harness.services.workspaces.create({ goal: 'x', repos })).rejects.toThrow(/cannot add web/);
    expect(harness.code.state.removed).toHaveLength(1);
    expect(harness.code.state.removed[0]).toMatch(/\/api$/);
    expect(harness.code.state.installs).toEqual([]);
    expect(harness.code.state.sessions).toHaveLength(0);
    expect(await harness.services.workspaces.list()).toEqual([]);
  });

  it('installs dependencies before anything can open a session', async () => {
    const harness = createHarness();
    const { install } = harness.code.dependencies;
    const during: Array<{ sessions: number; listed: number }> = [];
    harness.code.dependencies.install = async (worktree) => {
      during.push({ sessions: harness.code.state.sessions.length, listed: (await harness.services.workspaces.list()).length });
      await install(worktree);
    };
    const { ws } = await codeWorkspace(harness);
    expect(during).toEqual([
      { sessions: 0, listed: 0 },
      { sessions: 0, listed: 0 },
    ]);
    expect(harness.code.state.installs).toEqual([`/workspaces/${ws}/api`, `/workspaces/${ws}/web`]);
    expect(harness.code.state.sessions).toHaveLength(2);
  });

  it('opens the session anyway when an install fails, and says so naming the repo', async () => {
    const harness = createHarness();
    harness.code.state.failInstall = 'web';
    const { ws, state } = await codeWorkspace(harness);
    expect(harness.code.state.sessions.map((s) => s.request.worktree)).toEqual([`/workspaces/${ws}/api`, `/workspaces/${ws}/web`]);
    expect(harness.code.state.removed).toEqual([]);
    expect(state.workspace.agents).toHaveLength(1);
    expect(state.steps.filter((s) => s.kind === 'error')).toMatchObject([{ agent: state.workspace.agents[0]!.id, text: 'Could not install the dependencies of web: npm is not installed' }]);
    expect(harness.seen).toContainEqual({ type: 'agent.step', workspace: ws, step: expect.objectContaining({ kind: 'error' }) });
  });

  it('keeps a failed install of a workspace opened by name for its first agent, and tells it once', async () => {
    const harness = createHarness();
    harness.code.state.failInstall = 'web';
    const peer = await harness.services.workspaces.create({ title: 'Paging', repos });
    expect(peer.workspace.failedInstalls).toEqual([{ repo: 'web', error: 'npm is not installed' }]);
    const added = await harness.services.agents.add(peer.workspace.id, 'Add paging');
    const after = await harness.services.workspaces.state(peer.workspace.id);
    expect(after.workspace.failedInstalls).toBeUndefined();
    expect(after.steps.filter((s) => s.kind === 'error')).toMatchObject([{ agent: added.id, text: 'Could not install the dependencies of web: npm is not installed' }]);

    const orchestrated = await harness.services.workspaces.create({ title: 'Paging', repos, mode: 'orchestrated' });
    const orchestrator = await harness.services.workspaces.begin(orchestrated.workspace.id, 'Ship paging');
    const begun = await harness.services.workspaces.state(orchestrated.workspace.id);
    expect(begun.workspace.failedInstalls).toBeUndefined();
    expect(begun.steps.filter((s) => s.kind === 'error')).toMatchObject([{ agent: orchestrator.id, text: 'Could not install the dependencies of web: npm is not installed' }]);
  });

  it('refuses a repo that is not a project, and the same repo twice', async () => {
    const { services } = createHarness();
    await expect(services.workspaces.create({ goal: 'x', repos: [{ name: 'nope', base: 'main' }] })).rejects.toThrow(/no project/);
    await expect(services.workspaces.create({ goal: 'x', repos: [repos[0]!, repos[0]!] })).rejects.toThrow(/once/);
  });

  it('survives a session that cannot start, and tries again on demand', async () => {
    const harness = createHarness();
    harness.code.state.failOpen = 'web';
    const { ws } = await codeWorkspace(harness);
    const failing = await harness.services.code.mapState(ws);
    expect(failing.repos.find((r) => r.name === 'web')?.error).toMatch(/could not start: missing object/);
    harness.code.state.failOpen = undefined;
    const healed = await harness.services.code.mapState(ws);
    expect(healed.repos.find((r) => r.name === 'web')?.error).toBeUndefined();
  });

  it('lists projects with their branches, offering main first', async () => {
    const { services } = createHarness();
    expect(await services.code.projects()).toEqual([
      { name: 'api', branches: ['dev', 'main'], base: 'main' },
      { name: 'web', branches: ['dev', 'main'], base: 'main' },
    ]);
  });
});

describe('sessions', () => {
  it('forwards session events as domain events', async () => {
    const { harness, ws } = await codeWorkspace();
    harness.code.state.sessions[1]!.emit('views');
    expect(harness.seen).toContainEqual({ type: 'map.changed', workspace: ws, repo: 'web', aspect: 'views' });
  });

  it('resumes a stopped session with a new one on the next request', async () => {
    const { harness, ws } = await codeWorkspace();
    const { sessions } = harness.code.state;
    await harness.services.close();
    expect(sessions.every((s) => s.stopped)).toBe(true);
    await harness.services.code.mapSource(ws, 'api');
    expect(sessions).toHaveLength(3);
    expect(sessions[2]!.request.worktree).toBe(sessions[0]!.request.worktree);
  });

  it('opens one session for requests at the same time', async () => {
    const { harness, ws } = await codeWorkspace();
    await harness.services.close();
    await Promise.all([harness.services.code.mapSource(ws, 'api'), harness.services.code.mapSource(ws, 'api')]);
    expect(harness.code.state.sessions).toHaveLength(3);
  });
});

describe('uncommitted changes', () => {
  it('holds when any repo has uncommitted changes, and not once they are committed', async () => {
    const { harness, ws } = await codeWorkspace();
    expect(await harness.services.code.uncommitted(ws)).toBe(false);
    harness.code.state.uncommitted.add(`/workspaces/${ws}/web`);
    expect(await harness.services.code.uncommitted(ws)).toBe(true);
    harness.code.state.uncommitted.delete(`/workspaces/${ws}/web`);
    expect(await harness.services.code.uncommitted(ws)).toBe(false);
  });

  it('needs no running session', async () => {
    const { harness, ws } = await codeWorkspace();
    await harness.services.close();
    harness.code.state.uncommitted.add(`/workspaces/${ws}/api`);
    expect(await harness.services.code.uncommitted(ws)).toBe(true);
    expect(harness.code.state.sessions).toHaveLength(2);
  });
});

describe('the branch map', () => {
  it('can not be written to with artifact_update', async () => {
    const { harness, state } = await codeWorkspace();
    const result = await harness.backend.last().tool('artifact_update', { id: state.artifacts[0]!.id, base_version: 1, html: '{"repos":[]}', note: 'x' });
    expect(result).toMatchObject({ isError: true, text: expect.stringMatching(/commit/) });
  });
});

describe('impact through its tool', () => {
  it('passes Markdown on, with the repo as a heading if there are several', async () => {
    const { harness } = await codeWorkspace();
    expect((await harness.backend.last().tool('impact', {})).text).toBe('# api\n\n## impact\n\n# web\n\n## impact');
  });

  it('is plain with one repo', async () => {
    const { harness } = await codeWorkspace(createHarness(), repos.slice(0, 1));
    expect((await harness.backend.last().tool('impact', { target: 'list' })).text).toBe('## impact');
  });

  it('turns an unknown target into a helpful error, not a throw', async () => {
    const { harness } = await codeWorkspace();
    harness.code.state.impact = { status: 'not-found', message: 'Nothing matches "nope".' };
    const result = await harness.backend.last().tool('impact', { target: 'nope' });
    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/Nothing matches "nope"/);
    expect(result.text).toMatch(/Class\.method/);
  });

  it('also finds a path given with its repo folder', async () => {
    const { harness } = await codeWorkspace();
    const asked: Array<string | undefined> = [];
    const [api] = harness.code.state.sessions;
    api!.impact = async (target) => {
      asked.push(target);
      return { status: 'found', markdown: 'hit', symbols: [] };
    };
    await harness.backend.last().tool('impact', { target: 'api/src/a.ts' });
    expect(asked).toEqual(['src/a.ts']);
  });
});

const MODEL = {
  mechanisms: [
    { kind: 'mechanic' as const, id: 'paging', responsibility: 'Cut lists into pages.', dependsOn: ['item'], home: 'src/p.ts#Pager', symbols: ['src/p.ts#Pager', 'src/p.ts#Pager.page'], files: ['src/p.ts'], implementations: [], uses: ['item'], undeclared: [], unused: [] },
  ],
  entities: [],
  warnings: [],
};

describe('the model', () => {
  it('puts a line per id and the rules in the overview of a tagged repo, and nothing for an untagged one', async () => {
    const harness = createHarness();
    const { ws } = await codeWorkspace(harness);
    harness.code.state.models.set(`/workspaces/${ws}/api`, MODEL);
    await harness.services.agents.add(ws, 'more');
    const first = harness.backend.last().received[0]!;
    expect(first).toMatch(/model of api\/.*\n {4}- mechanic paging: Cut lists into pages\. · dependsOn item/);
    expect(first).toMatch(/working in the model:/);
    expect(first).not.toMatch(/model of web/);
    expect(await harness.services.code.modelAware(ws)).toEqual(['api']);
  });

  it('gives the orchestrator its own model rules, not the ones for building', async () => {
    const harness = createHarness();
    const { workspace } = await harness.services.workspaces.create({ goal: 'Add paging', mode: 'orchestrated', repos: repos.slice(0, 1) });
    harness.code.state.models.set(`/workspaces/${workspace.id}/api`, MODEL);
    const { services, store } = harness;
    const view = await workspaceOverview({ store, artifacts: services.artifacts, posts: services.posts, roles: createRoleRegistry(), code: () => services.code }, workspace.id, workspace.agents[0]!.id);
    expect(view).toMatch(/- mechanic paging/);
    expect(view).toContain('Locate the goal in the model before you plan');
    expect(view).not.toContain(MODEL_BUILDING_RULES[0]);
  });

  it('leaves the overview alone when nothing is tagged', async () => {
    const { harness } = await codeWorkspace();
    expect(harness.backend.last().received[0]).not.toMatch(/model of|working in the model/);
  });

  it('names the mechanism that owns each symbol impact mentions', async () => {
    const { harness, ws } = await codeWorkspace(createHarness(), repos.slice(0, 1));
    harness.code.state.models.set(`/workspaces/${ws}/api`, MODEL);
    harness.code.state.impact = { status: 'found', markdown: '## impact', symbols: ['src/p.ts#Pager.page', 'src/q.ts#other'] };
    const { text } = await harness.backend.last().tool('impact', {});
    expect(text).toMatch(/\*\*Mechanisms\*\*/);
    expect(text).toMatch(/- mechanic `paging`: `src\/p\.ts#Pager\.page`/);
    expect(text).toMatch(/in no mechanism: 1 of them/);
  });

  it('model_element gives one id in full, from any repo when none is named', async () => {
    const { harness, ws } = await codeWorkspace();
    harness.code.state.models.set(`/workspaces/${ws}/api`, MODEL);
    const { text, isError } = await harness.backend.last().tool('model_element', { id: 'paging' });
    expect(isError).toBeUndefined();
    expect(text).toMatch(/^## mechanic `paging` in api/);
    expect(text).toMatch(/- responsibility: Cut lists into pages\./);
  });

  it('model_element says when an id is unknown, and lists the known ids', async () => {
    const { harness, ws } = await codeWorkspace();
    harness.code.state.models.set(`/workspaces/${ws}/api`, MODEL);
    const missing = await harness.backend.last().tool('model_element', { id: 'paeging' });
    expect(missing.isError).toBe(true);
    expect(missing.text).toBe('No mechanic or entity "paeging". The known ids:\n- api: paging\n- web: (no model)');
    const elsewhere = await harness.backend.last().tool('model_element', { repo: 'web', id: 'paging' });
    expect(elsewhere.text).toMatch(/^No mechanic or entity "paging" in web\./);
    const noRepo = await harness.backend.last().tool('model_element', { repo: 'nope', id: 'paging' });
    expect(noRepo).toEqual({ text: 'No repo nope. The repos are: api, web.', isError: true });
  });

  it('model_element says when a design file does not read', async () => {
    const { harness, ws } = await codeWorkspace();
    harness.code.state.models.set(`/workspaces/${ws}/api`, { ...MODEL, designError: 'Unexpected end of JSON input' });
    const { text } = await harness.backend.last().tool('model_element', { id: 'paging' });
    expect(text).toMatch(/The design file can't be read.*\n- api: design unreadable: Unexpected end of JSON input$/);
  });
});

const PLANNED_ONLY = {
  mechanisms: [{ ...MODEL.mechanisms[0]!, symbols: [], files: [], uses: [], design: { status: 'planned' as const } }],
  entities: [],
  warnings: [],
  design: { counts: { planned: 1, built: 0, differs: 0, untracked: 0 }, rules: [], openQuestions: [] },
};

async function agentOf(role: string, models: Record<string, CodeModel> = {}) {
  const harness = createHarness();
  const { ws } = await codeWorkspace(harness);
  for (const [repo, model] of Object.entries(models)) harness.code.state.models.set(`/workspaces/${ws}/${repo}`, model);
  harness.picker.answer = async () => [{ role, instruction: 'Go' }];
  await harness.services.agents.add(ws, 'go');
  return { ws, first: harness.backend.last().received[0]!, options: harness.backend.last().options };
}

describe('role rules in the model', () => {
  it("adds the reader's role rules after the shared ones", async () => {
    const coder = await agentOf('coder', { api: MODEL });
    expect(coder.first).toMatch(/no more, no less\.\n {4}- Tags are JSDoc blocks[\s\S]*?\n {7}\*\/\n {4}- Tag the pieces a commit builds/);
    expect(coder.first).toMatch(/Never tag implementations/);
    const reviewer = await agentOf('reviewer', { api: MODEL });
    expect(reviewer.first).toMatch(/Flag every design element still planned or marked differs/);
    expect(reviewer.first).not.toMatch(/Tag the pieces/);
  });

  it('gives them for a repo that only has a design, and not without a model or design', async () => {
    expect((await agentOf('coder', { api: PLANNED_ONLY })).first).toMatch(/model of api\/[\s\S]*design: 1 planned[\s\S]*Tag the pieces a commit builds/);
    expect((await agentOf('coder')).first).not.toMatch(/Tag the pieces/);
  });
});

describe('reading and building rules (D3)', () => {
  it('gives the Architect the reading rule but no building rules, and a Coder both', async () => {
    const architect = await agentOf('architect', { api: MODEL });
    expect(architect.first).toContain(MODEL_READING_RULES[0]);
    for (const rule of MODEL_BUILDING_RULES) expect(architect.first).not.toContain(rule);
    const coder = await agentOf('coder', { api: MODEL });
    expect(coder.first).toContain(MODEL_READING_RULES[0]);
    for (const rule of MODEL_BUILDING_RULES.filter((rule) => rule !== MODEL_TAG_EXAMPLE)) expect(coder.first).toContain(rule);
  });

  it('shows a Coder the tag syntax, indented under its bullet, and not the Architect', async () => {
    const coder = await agentOf('coder', { api: MODEL });
    const [lead, ...example] = MODEL_TAG_EXAMPLE.split('\n');
    expect(coder.first).toContain(`    - ${lead}\n${example.map((line) => `      ${line}`).join('\n')}\n`);
    expect(coder.first).toMatch(/ {7}\* @mechanic report-export\n {7}\* @responsibility /);
    expect(coder.first).toMatch(/ {7}\* @entity report\n {7}\* @holds /);
    expect((await agentOf('architect', { api: MODEL })).first).not.toContain('@mechanic report-export');
  });

  it('names model_element in the model header only for a reader that has the tool', async () => {
    const researcher = await agentOf('researcher', { api: MODEL });
    expect(researcher.first).toContain('model of api/ (mechanics and entities):');
    expect(researcher.first).not.toContain('model_element');
    const coder = await agentOf('coder', { api: MODEL });
    expect(coder.first).toContain('model of api/ (mechanics and entities; model_element gives one in full):');
  });

  it('shows one design-unreadable line for a repo with a broken design and no tags', async () => {
    const { first } = await agentOf('coder', { api: { mechanisms: [], entities: [], warnings: [], designError: 'Unexpected end of JSON input' } });
    expect(first).toMatch(/model of api\/ \(.*\):\n {4}- design unreadable: Unexpected end of JSON input\n/);
    expect(first.match(/design unreadable/g)).toHaveLength(1);
  });
});

describe('modelLine', () => {
  const paging = MODEL.mechanisms[0]!;
  it('says only planned and differs, never untracked or built', () => {
    expect(modelLine({ ...paging, design: { status: 'planned' } })).toMatch(/ · planned, no code yet$/);
    expect(modelLine({ ...paging, design: { status: 'differs' } })).toMatch(/ · differs from the design$/);
    for (const status of ['untracked', 'built'] as const) {
      const line = modelLine({ ...paging, design: { status } });
      expect(line).toBe('mechanic paging: Cut lists into pages. · dependsOn item');
      expect(line).not.toMatch(/untracked/);
    }
  });
});

describe('the designs section', () => {
  it("lists each repo's design path for a role that writes designs, and for no other", async () => {
    const { ws, first } = await agentOf('architect');
    expect(first).toMatch(/designs \(write each repo's dyffle\.design\.json here, never in a worktree\):/);
    expect(first).toContain(`- api/: /workspaces/${ws}/designs/api.dyffle.design.json`);
    expect(first).toContain(`- web/: /workspaces/${ws}/designs/web.dyffle.design.json`);
    expect((await agentOf('coder')).first).not.toMatch(/designs \(/);
  });

  it('tells the backend which session writes designs, so its edits keep to the designs folder (Q10)', async () => {
    expect((await agentOf('architect')).options.writesDesigns).toBe(true);
    expect((await agentOf('coder')).options.writesDesigns).toBeUndefined();
  });
});

describe('the design files', () => {
  it('lists the repos that have one, with when it was written, and removes them all', async () => {
    const { harness, ws } = await codeWorkspace();
    const path = `/workspaces/${ws}/designs/web.dyffle.design.json`;
    expect(await harness.services.code.designs(ws)).toEqual([]);
    const written = new Date('2026-01-02T00:00:00Z');
    harness.code.state.designs.set(path, written);
    expect(await harness.services.code.designs(ws)).toEqual([{ repo: 'web', path, writtenAt: written }]);
    expect(await harness.services.code.removeDesigns(ws)).toEqual([{ repo: 'web', path, writtenAt: written }]);
    expect(harness.code.state.designs.size).toBe(0);
    expect(await harness.services.code.designs(ws)).toEqual([]);
  });
});

describe('the role', () => {
  it('carries the work loop: test, impact, commit', async () => {
    const { harness } = await codeWorkspace();
    const { options } = harness.backend.last();
    expect(options.prompt).toMatch(/Run the tests/);
    expect(options.prompt).toMatch(/Call impact/);
    expect(options.prompt).toMatch(/Commit, in each repo you changed/);
    expect(options.prompt).toMatch(/End every turn with your changes committed, or with a request_input/);
    expect(options.tools.map((t) => t.id)).not.toContain('checkpoint');
  });

  it('is only picked with repos attached', async () => {
    const harness = createHarness();
    const { workspace } = await harness.services.workspaces.create({ goal: 'scope' });
    await harness.services.agents.add(workspace.id, 'write code');
    expect(harness.picker.asked.at(-1)?.candidates.map((c) => c.id)).not.toContain('coder');
    const coded = await codeWorkspace(harness);
    await harness.services.agents.add(coded.ws, 'write code');
    expect(harness.picker.asked.at(-1)?.candidates.map((c) => c.id)).toContain('coder');
    expect(harness.picker.asked.at(-1)?.hasRepos).toBe(true);
  });

  it('roles besides the Coder get a shell too', async () => {
    const harness = createHarness();
    await harness.services.workspaces.create({ goal: 'scope' });
    expect(harness.backend.last().options.access).toBe('shell-and-files');
  });

  it('tells a new agent the branch and repos in its overview', async () => {
    const { harness } = await codeWorkspace();
    const first = harness.backend.last().received[0]!;
    expect(first).toMatch(/branch: drums\//);
    expect(first).toMatch(/api\/, from main: 1 files changed, \+2 -1/);
  });
});
