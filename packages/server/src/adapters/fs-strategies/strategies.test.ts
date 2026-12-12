import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFsStrategies } from './strategies.js';

const draft = { name: 'Mine', whenToUse: 'Always', playbook: 'Play', settings: { autonomy: 2 as const, reviews: 'end' as const, taskSize: 'M' as const } };

let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'drums-strategies-'));
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

describe('strategies on files', () => {
  it('is empty with nothing saved', async () => {
    const store = createFsStrategies(home);
    expect(await store.list()).toEqual([]);
    expect(await store.get('mine')).toBeUndefined();
  });

  it('writes strategies/<id>/v<n>.json and meta.json, and reads them back', async () => {
    const store = createFsStrategies(home);
    expect(await store.save('mine', draft)).toBe(1);
    expect(await store.save('mine', { ...draft, playbook: 'Two' }, 'retrospective of w1')).toBe(2);
    expect(JSON.parse(readFileSync(join(home, 'strategies', 'mine', 'meta.json'), 'utf8'))).toEqual({ current: 2 });
    const stored = await store.get('mine');
    expect(stored).toMatchObject({ id: 'mine', current: 2 });
    expect(stored!.versions.map((v) => [v.version, v.playbook, v.source])).toEqual([
      [1, 'Play', undefined],
      [2, 'Two', 'retrospective of w1'],
    ]);
  });

  it('deletes and resets through meta.json only, keeping every version file', async () => {
    const store = createFsStrategies(home);
    await store.save('mine', draft);
    await store.remove('mine');
    expect(await store.get('mine')).toMatchObject({ deleted: true });
    await store.reset('lean');
    expect(await store.get('lean')).toMatchObject({ current: 0, versions: [] });
    expect(existsSync(join(home, 'strategies', 'mine', 'v1.json'))).toBe(true);
  });

  it('gives racing saves different numbers', async () => {
    const store = createFsStrategies(home);
    const saved = await Promise.all(Array.from({ length: 5 }, () => store.save('mine', draft)));
    expect([...saved].sort()).toEqual([1, 2, 3, 4, 5]);
  });

  it('refuses an id that would leave its folder', async () => {
    await expect(createFsStrategies(home).get('../x')).rejects.toThrow();
  });
});

describe('hand-written strategies', () => {
  const writeVersion = (id: string, file: string, content: unknown) => {
    mkdirSync(join(home, 'strategies', id), { recursive: true });
    writeFileSync(join(home, 'strategies', id, file), typeof content === 'string' ? content : JSON.stringify(content));
  };

  it('reads a folder without meta.json: highest version is current, version and savedAt filled in', async () => {
    writeVersion('mine', 'v1.json', draft);
    writeVersion('mine', 'v2.json', { ...draft, playbook: 'Two' });
    const store = createFsStrategies(home);
    const stored = await store.get('mine');
    expect(stored).toMatchObject({ id: 'mine', current: 2 });
    expect(stored!.versions.map((v) => [v.version, v.playbook])).toEqual([
      [1, 'Play'],
      [2, 'Two'],
    ]);
    expect(Number.isNaN(Date.parse(stored!.versions[0]!.savedAt))).toBe(false);
    expect((await store.list()).map((entry) => entry.id)).toEqual(['mine']);
  });

  it('keeps a savedAt that is written', async () => {
    writeVersion('mine', 'v1.json', { ...draft, savedAt: '2026-01-01T00:00:00.000Z' });
    expect((await createFsStrategies(home).get('mine'))!.versions[0]!.savedAt).toBe('2026-01-01T00:00:00.000Z');
  });

  it('skips an invalid file with a warning instead of failing the list', async () => {
    const warnings: string[] = [];
    writeVersion('mine', 'v1.json', draft);
    writeVersion('mine', 'v2.json', '{ nope');
    writeVersion('other', 'v1.json', { name: 'No playbook' });
    const store = createFsStrategies(home, (text) => warnings.push(text));
    const listed = await store.list();
    expect(listed.map((entry) => [entry.id, entry.current])).toEqual([['mine', 1]]);
    expect(warnings).toHaveLength(2);
    expect(warnings.some((text) => text.includes(join('strategies', 'mine', 'v2.json')))).toBe(true);
    expect(warnings.some((text) => text.includes(join('strategies', 'other', 'v1.json')))).toBe(true);
  });

  it('saves on top of a hand-written folder', async () => {
    writeVersion('mine', 'v1.json', draft);
    const store = createFsStrategies(home);
    expect(await store.save('mine', { ...draft, playbook: 'Typed' })).toBe(2);
    expect(await store.get('mine')).toMatchObject({ current: 2 });
  });
});
