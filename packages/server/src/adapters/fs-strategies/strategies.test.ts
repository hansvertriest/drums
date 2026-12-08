import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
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
