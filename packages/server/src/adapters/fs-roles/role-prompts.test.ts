import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFsRolePrompts } from './role-prompts.js';

let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'drums-roles-'));
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

describe('role prompts on files', () => {
  it('is at the built-in version with nothing saved', async () => {
    const prompts = createFsRolePrompts(home);
    expect(await prompts.current('coder')).toBe(0);
    expect(await prompts.history('coder')).toEqual([]);
    expect(await prompts.get('coder', 0)).toBeUndefined();
  });

  it('writes roles/<role>/v<n>.md and current.json, and resets without deleting', async () => {
    const prompts = createFsRolePrompts(home);
    expect(await prompts.save('coder', 'One')).toBe(1);
    expect(await prompts.save('coder', 'Two')).toBe(2);
    expect(readFileSync(join(home, 'roles', 'coder', 'v1.md'), 'utf8')).toBe('One');
    expect(await prompts.current('coder')).toBe(2);
    await prompts.reset('coder');
    expect(await prompts.current('coder')).toBe(0);
    expect(existsSync(join(home, 'roles', 'coder', 'v2.md'))).toBe(true);
    expect((await prompts.history('coder')).map((entry) => entry.version)).toEqual([1, 2]);
  });

  it('keeps where a version came from beside it', async () => {
    const prompts = createFsRolePrompts(home);
    await prompts.save('coder', 'Typed');
    await prompts.save('coder', 'Proposed', 'retrospective of Paging');
    expect((await prompts.history('coder')).map((entry) => [entry.version, entry.source])).toEqual([
      [1, undefined],
      [2, 'retrospective of Paging'],
    ]);
  });

  it('gives racing saves different numbers', async () => {
    const prompts = createFsRolePrompts(home);
    const saved = await Promise.all(Array.from({ length: 6 }, (_, i) => prompts.save('coder', `v${i}`)));
    expect([...saved].sort()).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('reads a version edited by hand as it is now', async () => {
    const prompts = createFsRolePrompts(home);
    await prompts.save('coder', 'One');
    writeFileSync(join(home, 'roles', 'coder', 'v1.md'), 'Edited');
    expect(await prompts.get('coder', 1)).toBe('Edited');
  });

  it('refuses a role id that would leave its folder', async () => {
    await expect(createFsRolePrompts(home).current('../x')).rejects.toThrow();
  });
});
