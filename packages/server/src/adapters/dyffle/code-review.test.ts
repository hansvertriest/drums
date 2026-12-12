import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CodeReviewSession } from '@drums/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTempRepo, runGit, tempDirs, writeFile } from '../../testing/temp-repo.js';
import { createDyffleCodeReview } from './code-review.js';
import { startHost } from './host-client.js';

const dirs = tempDirs();
const opened: CodeReviewSession[] = [];
let parent: string;
let repo: string;
let review: ReturnType<typeof createDyffleCodeReview>;
/** Where drums keeps the design: outside the worktree. */
let design: string;

const viewerUrl = 'http://127.0.0.1:9/map/t/w/repo/';
const open = async (worktree = repo, baseRef = 'main') => {
  const session = await review.open({ worktree, baseRef, viewerUrl, design });
  opened.push(session);
  return session;
};

beforeEach(() => {
  parent = dirs.make('drums-dyffle-');
  ({ path: repo } = createTempRepo(parent));
  review = createDyffleCodeReview({ baseCacheDir: join(parent, 'cache') });
  design = join(parent, 'designs', 'repo.dyffle.design.json');
});
afterEach(async () => {
  await Promise.all(opened.splice(0).map((session) => session.stop()));
  dirs.cleanup();
});

const CHANGED = `export function add(a: number, b: number, c = 0): number {
  return a + b + c;
}

export function twice(a: number): number {
  return add(a, a);
}
`;

interface View {
  kind: string;
  title: string;
  stats?: { files: number; additions: number };
}
const viewsOf = async (session: CodeReviewSession) => (JSON.parse(await session.map.views()) as { views: View[] }).views;
const commit = (dir: string, message: string) => {
  runGit(dir, 'add', '-A');
  runGit(dir, 'commit', '-qm', message);
};

describe('a session', () => {
  it('announces itself so `dyffle comments` works, and takes that back on stop', async () => {
    const session = await open();
    const file = join(repo, '.dyffle', 'server.json');
    expect(JSON.parse(readFileSync(file, 'utf8')).url).toBe(viewerUrl);
    await session.stop();
    expect(existsSync(file)).toBe(false);
  });

  it('keeps the base index in the shared folder', async () => {
    await open();
    expect(existsSync(join(parent, 'cache'))).toBe(true);
    expect(existsSync(join(repo, '.dyffle'))).toBe(true);
  });

  it('keeps a dyffle of the branch, one per commit, and one of the uncommitted changes', async () => {
    const session = await open();
    runGit(repo, 'checkout', '-q', '-b', 'feature');
    writeFile(repo, 'src/math.ts', CHANGED);
    commit(repo, 'Add c');
    writeFile(repo, 'src/other.ts', 'export const x = 1;\n');
    await session.impact();
    const views = await viewsOf(session);
    expect(views.map((v) => [v.kind, v.title])).toEqual([
      ['branch', 'Whole branch'],
      ['commit', 'Add c'],
      ['uncommitted', 'Uncommitted changes'],
    ]);
    expect(views.map((v) => v.stats?.files)).toEqual([2, 1, 1]);
    expect(JSON.parse((await session.map.index(1))!).pr.changedFiles).toEqual(['src/math.ts']);
  });

  it('does not let a listener that throws stop a rebuild', async () => {
    const session = await open();
    session.subscribe(() => {
      throw new Error('a bad listener');
    });
    session.map.subscribe(() => {
      throw new Error('a bad frame');
    });
    writeFile(repo, 'src/math.ts', CHANGED);
    await session.impact();
    expect((await viewsOf(session)).at(-1)?.stats?.files).toBe(1);
  });

  it('tells listeners what changed, in the port\'s terms', async () => {
    const session = await open();
    const seen: string[] = [];
    session.subscribe((event) => seen.push(event));
    writeFile(repo, 'src/math.ts', CHANGED);
    await session.impact();
    expect(seen).toContain('views');
    expect(seen).not.toContain('feed');
  });

  it('resumes: a new session on the same worktree keeps the commits and reviews', async () => {
    const first = await open();
    runGit(repo, 'checkout', '-q', '-b', 'feature');
    writeFile(repo, 'src/math.ts', CHANGED);
    commit(repo, 'One');
    await first.impact();
    const sha = runGit(repo, 'rev-parse', 'HEAD').trim();
    await first.map.saveReview(`commit-${sha}`, JSON.stringify({ body: 'ok', comments: [], viewed: {} }));
    await first.stop();
    const second = await open();
    expect((await viewsOf(second)).map((v) => v.title)).toEqual(['Whole branch', 'One', 'Uncommitted changes']);
    expect(JSON.parse((await second.map.review(`commit-${sha}`))!).body).toBe('ok');
  });

  it('fails cleanly on a base that does not exist', async () => {
    await expect(review.open({ worktree: repo, baseRef: 'no-such-branch', viewerUrl, design })).rejects.toThrow();
  });
});

/** A design that plans one mechanic, which no code is tagged with. */
const DESIGN = { modelVersion: 1, source: 'design', mechanisms: [{ kind: 'mechanic', id: 'reporting', responsibility: 'Reports.' }], entities: [] };
const writeDesign = (value: unknown) => writeFile(join(parent, 'designs'), 'repo.dyffle.design.json', JSON.stringify(value));
const designOf = async (session: CodeReviewSession) => {
  const index = JSON.parse((await session.map.index(0))!) as { designLink?: { counts: Record<string, number> } };
  return index.designLink?.counts;
};

describe('the design drums keeps', () => {
  it('is what the map links the model with', async () => {
    writeDesign(DESIGN);
    const session = await open();
    expect(await designOf(session)).toEqual({ planned: 1, built: 0, differs: 0, untracked: 0 });
    expect(existsSync(join(repo, 'dyffle.design.json'))).toBe(false);
  });

  it('is left out while there is none, or while dyffle cannot read it', async () => {
    const first = await open();
    expect(await designOf(first)).toBeUndefined();
    await first.stop();
    writeFile(join(parent, 'designs'), 'repo.dyffle.design.json', '{ not json');
    const second = await open();
    expect(await designOf(second)).toBeUndefined();
    expect((await second.model()).designError).toContain('repo.dyffle.design.json');
  });
});

describe('a change to the design', () => {
  it('restarts the session with it when the file appears, changes or goes, and the map keeps working', async () => {
    const session = await open();
    const seen: string[] = [];
    session.subscribe((event) => seen.push(event));
    writeDesign(DESIGN);
    await vi.waitFor(async () => expect(await designOf(session)).toMatchObject({ planned: 1 }), { timeout: 15_000, interval: 200 });
    expect(seen).toContain('views');
    writeDesign({ ...DESIGN, mechanisms: [...DESIGN.mechanisms, { kind: 'mechanic', id: 'export', responsibility: 'Exports.' }] });
    await vi.waitFor(async () => expect(await designOf(session)).toMatchObject({ planned: 2 }), { timeout: 15_000, interval: 200 });
    rmSync(design);
    await vi.waitFor(async () => expect(await designOf(session)).toBeUndefined(), { timeout: 15_000, interval: 200 });
    expect((await viewsOf(session)).map((v) => v.kind)).toEqual(['branch', 'uncommitted']);
    expect(JSON.parse(readFileSync(join(repo, '.dyffle', 'server.json'), 'utf8')).url).toBe(viewerUrl);
  }, 60_000);

  it('keeps the design it has while the file does not read, and says why', async () => {
    writeDesign(DESIGN);
    const session = await open();
    expect((await session.model()).designError).toBeUndefined();
    writeFile(join(parent, 'designs'), 'repo.dyffle.design.json', '{ half');
    await vi.waitFor(async () => expect((await session.model()).designError).toContain('repo.dyffle.design.json'), { timeout: 10_000, interval: 200 });
    expect(await designOf(session)).toMatchObject({ planned: 1 });
    expect((await session.model()).design).toMatchObject({ counts: { planned: 1 } });
  }, 15_000);
});

describe('impact', () => {
  it('sees an edit made just now', async () => {
    const session = await open();
    writeFile(repo, 'src/math.ts', CHANGED);
    const result = await session.impact('add');
    expect(result).toMatchObject({ status: 'found', markdown: expect.stringMatching(/signature changed/) });
  });

  it('answers all four shapes', async () => {
    const session = await open();
    writeFile(repo, 'src/more.ts', 'export class A { add(): void {} }\nexport class B { add(): void {} }\n');
    expect(await session.impact()).toMatchObject({ status: 'found' });
    expect(await session.impact('src/math.ts')).toMatchObject({ status: 'found', markdown: expect.stringContaining('twice') });
    expect(await session.impact('twice')).toMatchObject({ status: 'found' });
    expect(await session.impact('A.add')).toMatchObject({ status: 'found', symbols: ['src/more.ts#A.add'] });
    expect(await session.impact('twice')).toMatchObject({ symbols: expect.arrayContaining(['src/math.ts#twice', 'src/math.ts#add']) });
    expect((await session.impact('add')).status).toBe('ambiguous');
  });

  it('turns an unknown target into a result', async () => {
    const session = await open();
    expect(await session.impact('nothingLikeThis')).toMatchObject({ status: 'not-found', message: expect.stringMatching(/nothingLikeThis/) });
  });
});

const TAGGED = `/**
 * @mechanic note-file
 * @responsibility Keep notes in one file.
 * @dependsOn note
 */
export class NoteFile {
  read(): Note[] { return []; }
}

/** @entity note
 * @holds A note's text.
 * @invariant text is never empty
 */
export interface Note { text: string }

export function edit(file: NoteFile): Note[] {
  return file.read();
}
`;

describe('the model', () => {
  it('is empty without tags', async () => {
    const session = await open();
    expect(await session.model()).toEqual({ mechanisms: [], entities: [], warnings: [] });
  });

  it('holds the tagged mechanics and entities, in drums\' shape, with an edit made just now', async () => {
    const session = await open();
    writeFile(repo, 'src/notes.ts', TAGGED);
    const model = await session.model();
    expect(model.mechanisms).toEqual([
      expect.objectContaining({
        kind: 'mechanic',
        id: 'note-file',
        responsibility: 'Keep notes in one file.',
        dependsOn: ['note'],
        home: 'src/notes.ts#NoteFile',
        symbols: expect.arrayContaining(['src/notes.ts#NoteFile', 'src/notes.ts#NoteFile.read']),
        files: ['src/notes.ts'],
        implementations: ['src/notes.ts#edit'],
        undeclared: [],
        unused: [],
      }),
    ]);
    expect(model.entities).toEqual([expect.objectContaining({ id: 'note', holds: "A note's text.", invariants: ['text is never empty'] })]);
    expect(model.design).toBeUndefined();
  });

  it('carries the design: statuses, differences, planned ids and counts', async () => {
    writeFile(repo, 'src/notes.ts', TAGGED);
    writeDesign({
      ...DESIGN,
      title: 'Notes',
      mechanisms: [...DESIGN.mechanisms, { kind: 'mechanic', id: 'note-file', responsibility: 'Something else.' }],
      rules: [{ id: 'r1', text: 'Only note-file touches the disk.', appliesTo: ['note-file'] }],
    });
    const model = await (await open()).model();
    expect(model.mechanisms.map(({ id, design }) => [id, design?.status])).toEqual([
      ['note-file', 'differs'],
      ['reporting', 'planned'],
    ]);
    expect(model.mechanisms[0]!.design?.differences).toEqual([{ field: 'responsibility', design: 'Something else.', code: 'Keep notes in one file.' }]);
    expect(model.mechanisms[1]).toMatchObject({ responsibility: 'Reports.', symbols: [] });
    expect(model.design).toMatchObject({ title: 'Notes', counts: { planned: 1, differs: 1, untracked: 1 }, rules: [{ id: 'r1', appliesTo: ['note-file'] }] });
  });
});

describe('the model check', () => {
  it('finds nothing without tags', async () => {
    expect(await (await open()).modelCheck()).toEqual({ errors: 0, warnings: 0, problems: [] });
  });

  it('reports a second home for an id as an error, with an edit made just now', async () => {
    const session = await open();
    writeFile(repo, 'src/notes.ts', TAGGED);
    expect((await session.modelCheck()).errors).toBe(0);
    writeFile(repo, 'src/other.ts', '/**\n * @mechanic note-file\n * @responsibility Also notes.\n */\nexport class Other {}\n');
    const check = await session.modelCheck();
    expect(check.errors).toBeGreaterThan(0);
    expect(check.problems[0]).toMatchObject({ severity: 'error', type: 'conflict', id: 'note-file' });
  });

  it('checks against the design: a planned dependency is only a warning', async () => {
    writeFile(repo, 'src/notes.ts', TAGGED.replace('@dependsOn note', '@dependsOn note, reporting'));
    writeDesign(DESIGN);
    const check = await (await open()).modelCheck();
    expect(check.errors).toBe(0);
    expect(check.problems).toContainEqual(expect.objectContaining({ severity: 'warning', type: 'planned-dependency' }));
  });
});

describe('reviews', () => {
  const comment = { id: 'c1', path: 'src/math.ts', line: 2, side: 'RIGHT', body: 'Why c?', code: '  return a + b + c;', symbol: 'src/math.ts#add', created: 1 };
  const save = (session: CodeReviewSession, comments: unknown[], body = '', viewed = {}) =>
    session.map.saveReview('live', JSON.stringify({ body, comments, viewed }));

  it('has nothing pending without comments', async () => {
    await open();
    expect(await review.pendingReview(repo, [])).toEqual({ markdown: '', comments: 0, marks: [] });
  });

  it('gives the Markdown of `dyffle comments` for what is pending', async () => {
    const session = await open();
    writeFile(repo, 'src/math.ts', CHANGED);
    await session.impact();
    await save(session, [comment]);
    const pending = await review.pendingReview(repo, []);
    expect(pending.comments).toBe(1);
    expect(pending.markdown).toContain('## Whole branch (live)');
    expect(pending.markdown).toContain('**src/math.ts:2 in `add`**');
    expect(pending.markdown).toContain('Why c?');
    expect(pending.markdown).not.toContain('outdated');
  });

  it('marks a comment outdated when its line moved on, as dyffle does', async () => {
    const session = await open();
    writeFile(repo, 'src/math.ts', CHANGED);
    await save(session, [{ ...comment, code: 'something else' }]);
    expect((await review.pendingReview(repo, [])).markdown).toContain('outdated');
  });

  it('leaves out what was delivered, and brings back an edited comment and new ones', async () => {
    const session = await open();
    await save(session, [comment]);
    const first = await review.pendingReview(repo, []);
    expect(await review.pendingReview(repo, first.marks)).toMatchObject({ comments: 0, markdown: '' });
    await save(session, [{ ...comment, body: 'Actually, why c?' }, { ...comment, id: 'c2', line: 1, body: 'And this' }]);
    const next = await review.pendingReview(repo, first.marks);
    expect(next.comments).toBe(2);
    await save(session, [comment, { ...comment, id: 'c2', line: 1, body: 'And this' }]);
    const onlyNew = await review.pendingReview(repo, first.marks);
    expect(onlyNew.comments).toBe(1);
    expect(onlyNew.markdown).toContain('And this');
    expect(onlyNew.markdown).not.toContain('Why c?');
  });

  it('leaves out reviews of feed posts from before dyffle 0.7, which nothing shows any more', async () => {
    const session = await open();
    await save(session, [comment]);
    writeFileSync(join(repo, '.dyffle', 'reviews', 'post-1.json'), JSON.stringify({ key: 'post-1', body: 'Old', comments: [{ ...comment, id: 'old' }], viewed: {} }));
    const pending = await review.pendingReview(repo, []);
    expect(pending.comments).toBe(1);
    expect(pending.markdown).not.toContain('Old');
  });

  it('counts an overall comment as pending, with no line comments', async () => {
    const session = await open();
    await save(session, [], 'Looks fine overall');
    const pending = await review.pendingReview(repo, []);
    expect(pending).toMatchObject({ comments: 0, marks: [expect.any(String)] });
    expect(pending.markdown).toContain('Looks fine overall');
  });

  it('keeps comments and Viewed in the worktree, through the session', async () => {
    const session = await open();
    await save(session, [comment], '', { 'src/math.ts': 'hash' });
    expect(JSON.parse((await session.map.review('live'))!)).toMatchObject({ viewed: { 'src/math.ts': 'hash' }, comments: [{ id: 'c1' }] });
    expect(existsSync(join(repo, '.dyffle', 'reviews', 'live.json'))).toBe(true);
    await expect(session.map.saveReview('live', '{"nope":1}')).rejects.toMatchObject({ name: 'InvalidError' });
  });
});

describe('two sessions on worktrees of one repo', () => {
  it('do not interfere, and share the base index', async () => {
    runGit(repo, 'worktree', 'add', '-b', 'one', join(parent, 'a'), 'main');
    runGit(repo, 'worktree', 'add', '-b', 'two', join(parent, 'b'), 'main');
    const [a, b] = [await open(join(parent, 'a')), await open(join(parent, 'b'))];
    writeFile(join(parent, 'a'), 'src/a.ts', 'export const a = 1;\n');
    commit(join(parent, 'a'), 'A');
    writeFile(join(parent, 'b'), 'src/b.ts', 'export const b = 1;\nexport const c = 2;\n');
    await Promise.all([a.impact(), b.impact()]);
    expect((await viewsOf(a)).map((v) => v.title)).toEqual(['Whole branch', 'A', 'Uncommitted changes']);
    expect((await viewsOf(b)).map((v) => [v.title, v.stats?.additions])).toEqual([
      ['Whole branch', 2],
      ['Uncommitted changes', 2],
    ]);
    expect(await a.map.index(0)).not.toContain('src/b.ts');
    expect(await b.map.index(0)).not.toContain('src/a.ts');
    const refs = runGit(repo, 'for-each-ref', '--format=%(refname)', 'refs/dyffle');
    expect(refs.trim().split('\n').sort()).toEqual(['refs/dyffle/worktrees/a/live', 'refs/dyffle/worktrees/b/live']);
    expect(readdirSync(join(parent, 'cache'))).toHaveLength(1);
  });
});

describe('the viewer', () => {
  it('serves the page without web fonts', () => {
    const html = review.viewerHtml();
    expect(html).toContain('<script>');
    expect(html).not.toContain('fonts.googleapis');
  });
});

describe('the dyffle process', () => {
  const alive = (pid: number) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };

  it('runs each session in a process of its own, and ends it on stop', async () => {
    const host = await startHost({ root: repo, baseRef: 'main', baseCacheDir: join(parent, 'cache'), viewerUrl, design });
    expect(host.pid).toBeDefined();
    expect(host.pid).not.toBe(process.pid);
    expect(await host.call('labels')).toContain('Branch (live)');
    await host.stop();
    expect(alive(host.pid!)).toBe(false);
  });

  it('fails every call once the process is gone, instead of hanging', async () => {
    const host = await startHost({ root: repo, baseRef: 'main', baseCacheDir: join(parent, 'cache'), viewerUrl, design });
    process.kill(host.pid!, 'SIGKILL');
    await expect(host.call('views')).rejects.toThrow(/dyffle process/);
    await host.stop();
  });

  it('is gone when the session cannot start', async () => {
    await expect(startHost({ root: repo, baseRef: 'nope', baseCacheDir: join(parent, 'cache'), viewerUrl, design })).rejects.toThrow();
  });
});
