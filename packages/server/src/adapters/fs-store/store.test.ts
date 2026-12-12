import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Store } from '@drums/core';
import type { Workspace } from '@drums/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFsStore } from './store.js';

const at = '2026-01-01T00:00:00.000Z';
const workspace: Workspace = { id: 'w1', goal: 'Goal', createdAt: at, agents: [], repos: [], permissions: [], nudges: {}, handoversInARow: 0 };

let root: string;
let store: Store;
const data = (...parts: string[]) => join(root, 'w1', '.drums', ...parts);
const allFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? allFiles(join(dir, e.name)) : [e.name]));

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'drums-store-'));
  store = createFsStore(root);
  await store.createWorkspace(workspace);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('workspaces', () => {
  it('writes workspace.json in the workspace folder and reads it back', async () => {
    expect(JSON.parse(readFileSync(data('workspace.json'), 'utf8'))).toEqual(workspace);
    expect(await store.getWorkspace('w1')).toEqual(workspace);
    expect(await store.listWorkspaces()).toEqual([workspace]);
    expect(store.workspacePath('w1')).toBe(join(root, 'w1'));
  });

  it('keeps images under .drums, never overwrites one, and refuses names that are no image', async () => {
    const path = await store.saveImage('w1', 'i1.png', new Uint8Array([7]));
    expect(path).toBe(data('images', 'i1.png'));
    expect(await store.readImage('w1', 'i1.png')).toEqual(Buffer.from([7]));
    expect(await store.readImage('w1', 'i2.png')).toBeUndefined();
    await expect(store.saveImage('w1', 'i1.png', new Uint8Array([8]))).rejects.toThrow();
    await expect(store.saveImage('w1', '../x.png', new Uint8Array([8]))).rejects.toThrow();
    // Temp plus link, like every other write: nothing is left beside the image.
    expect(readdirSync(dirname(path))).toEqual(['i1.png']);
  });

  it('keeps whether an artifact is archived in its meta', async () => {
    const meta = await store.createArtifact('w1', { title: 'T', kind: 'html', createdAt: new Date(0).toISOString() });
    expect(await store.setArtifactArchived('w1', meta.id, true)).toEqual({ ...meta, archived: true });
    expect((await store.getArtifact('w1', meta.id))?.archived).toBe(true);
    expect(await store.setArtifactArchived('w1', meta.id, false)).toEqual(meta);
    expect((await store.getArtifact('w1', meta.id))?.archived).toBeUndefined();
    expect(await store.setArtifactArchived('w1', 'a99', true)).toBeUndefined();
  });

  it('is empty when the root does not exist yet', async () => {
    expect(await createFsStore(join(root, 'nope')).listWorkspaces()).toEqual([]);
  });

  it('ignores folders that are not workspaces', async () => {
    mkdirSync(join(root, 'something-else'));
    writeFileSync(join(root, '.DS_Store'), '');
    expect((await store.listWorkspaces()).map((w) => w.id)).toEqual(['w1']);
  });

  it('keeps concurrent updates', async () => {
    const add = (id: string) => (w: Workspace): Workspace => ({ ...w, agents: [...w.agents, { id, role: 'scoper', name: 'S', status: 'idle' }] });
    await Promise.all(['a', 'b', 'c', 'd'].map((id) => store.updateWorkspace('w1', add(id))));
    expect((await store.getWorkspace('w1'))?.agents).toHaveLength(4);
  });

  it('keeps working after a failed update', async () => {
    await expect(store.updateWorkspace('w1', () => { throw new Error('boom'); })).rejects.toThrow('boom');
    expect((await store.updateWorkspace('w1', (w) => ({ ...w, goal: 'New' }))).goal).toBe('New');
  });

  it('refuses to create a workspace twice', async () => {
    await expect(store.createWorkspace(workspace)).rejects.toThrow('already exists');
  });

  it('refuses a corrupt file, naming it', async () => {
    writeFileSync(data('workspace.json'), '{"id":"w1"}');
    await expect(store.getWorkspace('w1')).rejects.toThrow('workspace.json is not valid');
  });

  it('refuses ids that would leave the root', async () => {
    await expect(store.getWorkspace('../../etc')).rejects.toThrow();
    expect(() => store.workspacePath('..')).toThrow();
  });

  it('leaves no temp files behind', async () => {
    await store.updateWorkspace('w1', (w) => ({ ...w, goal: 'x' }));
    await store.appendPost('w1', { kind: 'message', agent: 'a', at, text: 't' });
    expect(allFiles(join(root, 'w1')).filter((f) => f.endsWith('.tmp'))).toEqual([]);
  });
});

describe('posts and steps', () => {
  it('stores one numbered file per post, in order', async () => {
    await store.appendPost('w1', { kind: 'message', agent: 'a', at, text: 'one' });
    const second = await store.appendPost('w1', { kind: 'note', agent: 'a', at, title: 't', message: 'two' });
    expect(second.seq).toBe(2);
    expect(existsSync(data('posts', '0002.json'))).toBe(true);
    expect((await store.listPosts('w1')).map((p) => p.seq)).toEqual([1, 2]);
  });

  it('gives racing appends different numbers', async () => {
    await Promise.all(Array.from({ length: 12 }, () => store.appendStep('w1', { kind: 'text', agent: 'a', at, text: 't' })));
    expect((await store.listSteps('w1')).map((s) => s.seq)).toEqual(Array.from({ length: 12 }, (_, i) => i + 1));
  });

  it('keeps lists sorted past four digits', async () => {
    mkdirSync(data('steps'), { recursive: true });
    const entry = (seq: number) => JSON.stringify({ seq, kind: 'text', agent: 'a', at, text: 't' });
    writeFileSync(data('steps', '10000.json'), entry(10000));
    writeFileSync(data('steps', '0002.json'), entry(2));
    expect((await store.listSteps('w1')).map((s) => s.seq)).toEqual([2, 10000]);
  });
});

describe('turns', () => {
  it('stores one numbered file per turn and reads it back through the schema', async () => {
    const usage = { costUsd: 0.1, inputTokens: 10, outputTokens: 2, cacheReadTokens: 0, cacheCreationTokens: 5, durationMs: 900, numTurns: 1 };
    await store.appendTurn('w1', { agent: 'a', role: 'coder', startedAt: at, endedAt: at, outcome: 'success', usage });
    await store.appendTurn('w1', { agent: 'a', role: 'coder', startedAt: at, endedAt: at, outcome: 'stopped' });
    expect(existsSync(data('turns', '0002.json'))).toBe(true);
    expect(await store.listTurns('w1')).toEqual([
      { seq: 1, agent: 'a', role: 'coder', startedAt: at, endedAt: at, outcome: 'success', usage },
      { seq: 2, agent: 'a', role: 'coder', startedAt: at, endedAt: at, outcome: 'stopped' },
    ]);
  });

  it('is empty for a workspace from before turns were recorded', async () => {
    expect(await store.listTurns('w1')).toEqual([]);
  });
});

describe('what agents were told', () => {
  const part = { id: 'user', title: 'Your message', kind: 'user' as const, text: 'Hi', approxTokens: 1, sent: true };
  it('keeps one file per agent with its latest turns, numbering on past the ones it drops', async () => {
    await Promise.all([1, 2, 3].map(() => store.appendTold('w1', 'a', { at, kind: 'message', parts: [part], approxTokens: 1 }, 2)));
    await store.appendTold('w1', 'b', { at, kind: 'start', parts: [], approxTokens: 0 }, 2);
    expect(existsSync(data('told', 'a.json'))).toBe(true);
    expect((await store.listTold('w1', 'a')).map((turn) => turn.seq)).toEqual([2, 3]);
    expect(await store.listTold('w1', 'b')).toEqual([{ seq: 1, at, kind: 'start', parts: [], approxTokens: 0 }]);
    expect(await store.listTold('w1', 'c')).toEqual([]);
  });

  it('keeps the latest start past the turns it keeps', async () => {
    await store.appendTold('w1', 'a', { at, kind: 'start', parts: [], approxTokens: 0 }, 2);
    for (let i = 0; i < 3; i++) await store.appendTold('w1', 'a', { at, kind: 'message', parts: [part], approxTokens: 1 }, 2);
    expect((await store.listTold('w1', 'a')).map((turn) => [turn.seq, turn.kind])).toEqual([[1, 'start'], [3, 'message'], [4, 'message']]);
  });

  it('reads a corrupt file as empty, says so once, and writes over it on the next turn', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      mkdirSync(data('told'), { recursive: true });
      writeFileSync(data('told', 'a.json'), '{"last": 7, "turns": [{"seq": "x"');
      expect(await store.listTold('w1', 'a')).toEqual([]);
      const turn = await store.appendTold('w1', 'a', { at, kind: 'message', parts: [part], approxTokens: 1 }, 2);
      expect(turn.seq).toBe(8);
      expect((await store.listTold('w1', 'a')).map((entry) => entry.seq)).toEqual([8]);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0]![0])).toContain('a.json is not valid');
    } finally {
      warn.mockRestore();
    }
  });
});

describe('tasks', () => {
  const draft = { by: 'a', role: 'coder', title: 'Add paging', instruction: 'Do it', status: 'queued' as const, createdAt: at };

  it('stores tasks/t<n>.json with the next id, and reads them back in order', async () => {
    const tasks = await Promise.all(Array.from({ length: 11 }, () => store.createTask('w1', draft)));
    expect(new Set(tasks.map((t) => t.id)).size).toBe(11);
    expect(existsSync(data('tasks', 't11.json'))).toBe(true);
    expect((await store.listTasks('w1')).map((t) => t.id)).toEqual(Array.from({ length: 11 }, (_, i) => `t${i + 1}`));
  });

  it('keeps concurrent updates of one task', async () => {
    const { id } = await store.createTask('w1', draft);
    await Promise.all(Array.from({ length: 8 }, (_, i) => store.updateTask('w1', id, (t) => ({ ...t, instruction: `${t.instruction}${i}` }))));
    expect((await store.getTask('w1', id))!.instruction).toHaveLength('Do it'.length + 8);
  });

  it('is empty for a workspace from before tasks, and refuses to update a task that is not there', async () => {
    expect(await store.listTasks('w1')).toEqual([]);
    expect(await store.getTask('w1', 't1')).toBeUndefined();
    await expect(store.updateTask('w1', 't1', (t) => t)).rejects.toThrow(/No task t1/);
  });

  it('refuses a task id that would leave its folder', async () => {
    await expect(store.getTask('w1', '../w2')).rejects.toThrow();
  });
});

describe('decisions', () => {
  it('stores one numbered file per decision, and reads them back', async () => {
    await store.appendDecision('w1', { agent: 'o', at, decision: 'Split it', reason: 'Parallel', task: 't1' });
    expect(existsSync(data('decisions', '0001.json'))).toBe(true);
    expect(await store.listDecisions('w1')).toEqual([{ seq: 1, agent: 'o', at, decision: 'Split it', reason: 'Parallel', task: 't1' }]);
  });
});

describe('proposals', () => {
  it('stores proposals/p<n>.json, and rewrites one as its status changes', async () => {
    const draft = { by: 'o', at, target: { kind: 'role' as const, id: 'coder' }, base: 0, change: { text: 'x' }, reason: 'r', status: 'proposed' as const };
    const first = await store.createProposal('w1', draft);
    await store.createProposal('w1', draft);
    expect(existsSync(data('proposals', 'p2.json'))).toBe(true);
    await store.updateProposal('w1', first.id, (p) => ({ ...p, status: 'applied', result: 'coder v1' }));
    expect((await store.listProposals('w1')).map((p) => [p.id, p.status])).toEqual([
      ['p1', 'applied'],
      ['p2', 'proposed'],
    ]);
    await expect(store.updateProposal('w1', 'p9', (p) => p)).rejects.toThrow(/No proposal p9/);
  });
});

describe('artifacts', () => {
  const version = (n: number) => ({ version: n, by: 'a', note: `n${n}`, at });
  const meta = { title: 'T', kind: 'html', createdAt: at };

  it('lays versions out as v1.html and v1.json', async () => {
    const { id } = await store.createArtifact('w1', meta);
    expect(id).toBe('a1');
    expect(await store.addVersion('w1', id, version(1), '<p>one</p>')).toBe(true);
    expect(readFileSync(data('artifacts', 'a1', 'v1.html'), 'utf8')).toBe('<p>one</p>');
    expect(JSON.parse(readFileSync(data('artifacts', 'a1', 'v1.json'), 'utf8'))).toEqual(version(1));
    expect(JSON.parse(readFileSync(data('artifacts', 'a1', 'meta.json'), 'utf8'))).toMatchObject({ title: 'T', kind: 'html' });
    expect(await store.readVersion('w1', id, 1)).toBe('<p>one</p>');
  });

  it('never rewrites a version', async () => {
    const { id } = await store.createArtifact('w1', meta);
    await store.addVersion('w1', id, version(1), '<p>one</p>');
    const before = statSync(data('artifacts', 'a1', 'v1.html')).mtimeMs;
    expect(await store.addVersion('w1', id, { ...version(1), note: 'other' }, '<p>evil</p>')).toBe(false);
    expect(await store.readVersion('w1', id, 1)).toBe('<p>one</p>');
    expect((await store.listVersions('w1', id))[0]?.note).toBe('n1');
    expect(statSync(data('artifacts', 'a1', 'v1.html')).mtimeMs).toBe(before);
  });

  it('lets only one of two racing versions win, and keeps its content', async () => {
    const { id } = await store.createArtifact('w1', meta);
    const results = await Promise.all(['x', 'y', 'z'].map((c) => store.addVersion('w1', id, version(1), `<p>${c}</p>`)));
    expect(results.filter(Boolean)).toHaveLength(1);
    const winner = ['x', 'y', 'z'][results.indexOf(true)];
    expect(await store.readVersion('w1', id, 1)).toBe(`<p>${winner}</p>`);
  });

  it('replaces an unpublished html left by a crash', async () => {
    const { id } = await store.createArtifact('w1', meta);
    writeFileSync(data('artifacts', 'a1', 'v1.html'), 'half');
    expect(await store.readVersion('w1', id, 1)).toBeUndefined();
    expect(await store.addVersion('w1', id, version(1), '<p>one</p>')).toBe(true);
    expect(await store.readVersion('w1', id, 1)).toBe('<p>one</p>');
  });

  it('lists versions by number, past nine', async () => {
    const { id } = await store.createArtifact('w1', meta);
    for (const n of [1, 2, 10, 9]) await store.addVersion('w1', id, version(n), 'x');
    expect((await store.listVersions('w1', id)).map((v) => v.version)).toEqual([1, 2, 9, 10]);
  });

  it('gives artifacts different ids, in order', async () => {
    const created = await Promise.all([store.createArtifact('w1', meta), store.createArtifact('w1', meta)]);
    expect(created.map((a) => a.id).sort()).toEqual(['a1', 'a2']);
    expect((await store.listArtifacts('w1')).map((a) => a.id)).toEqual(['a1', 'a2']);
  });

  it('refuses an artifact id that would leave its folder', async () => {
    await expect(store.getArtifact('w1', '../secrets')).rejects.toThrow();
  });
});

describe('answers', () => {
  it('keeps them per version in answers/<id>-v<n>.json', async () => {
    const set = { artifact: 'a1', version: 3, answers: [{ name: 'n', label: 'L', value: 'v' }] };
    await store.saveAnswers('w1', set);
    expect(existsSync(data('answers', 'a1-v3.json'))).toBe(true);
    expect(await store.getAnswers('w1', 'a1', 3)).toEqual(set);
    expect(await store.getAnswers('w1', 'a1', 4)).toBeUndefined();
  });
});
