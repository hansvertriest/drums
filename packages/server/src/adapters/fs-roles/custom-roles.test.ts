import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createArtifactKindRegistry, createRoleRegistry, createToolRegistry, standardShared } from '@drums/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFsCustomRoles, loadCustomRoles } from './custom-roles.js';

const roles = createRoleRegistry();
const tools = createToolRegistry();
const kinds = createArtifactKindRegistry();

let home: string;
let warnings: string[];
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'drums-custom-roles-'));
  warnings = [];
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

const write = (role: string, file: string, content: unknown) => {
  mkdirSync(join(home, 'roles', role), { recursive: true });
  writeFileSync(join(home, 'roles', role, file), typeof content === 'string' ? content : JSON.stringify(content));
};
const load = () => loadCustomRoles(home, { builtIn: roles.has, tool: tools.has, artifactKind: kinds.has, warn: (text) => warnings.push(text) });

const valid = { name: 'Writer', summary: 'Writes the docs.', approach: 'You are the Writer.', tools: ['post', 'artifact_create'] };

describe('custom roles from role.json', () => {
  it('reads nothing when there is no roles folder', async () => {
    expect(await load()).toEqual([]);
  });

  it('reads a valid role, with the folder as its id and the standard shared blocks', async () => {
    write('writer', 'role.json', { ...valid, access: 'shell-and-files', defaultArtifactKind: 'html', defaultTaskKind: 'design', handoverNeedsOk: true });
    const [role] = await load();
    expect(role).toEqual({ id: 'writer', ...valid, access: 'shell-and-files', defaultArtifactKind: 'html', defaultTaskKind: 'design', handoverNeedsOk: true, shared: standardShared });
    expect(warnings).toEqual([]);
    expect(createRoleRegistry([...roles.list(), role!]).get('writer').name).toBe('Writer');
  });

  it('takes the approach from approach.md when role.json leaves it out', async () => {
    write('writer', 'role.json', { ...valid, approach: undefined });
    write('writer', 'approach.md', '# Writer\n\nLong prompt.\n');
    expect((await load())[0]?.approach).toBe('# Writer\n\nLong prompt.');
  });

  it('leaves prompt-override folders of built-ins alone', async () => {
    write('coder', 'v1.md', 'Override');
    expect(await load()).toEqual([]);
    expect(warnings).toEqual([]);
  });

  it('skips a role whose id is a built-in', async () => {
    write('coder', 'role.json', valid);
    expect(await load()).toEqual([]);
    expect(warnings[0]).toContain(join('roles', 'coder', 'role.json'));
    expect(warnings[0]).toContain('built-in');
  });

  it('skips a role with an unknown tool, and keeps the others', async () => {
    write('bad', 'role.json', { ...valid, tools: ['post', 'teleport'] });
    write('writer', 'role.json', valid);
    expect((await load()).map((role) => role.id)).toEqual(['writer']);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain(join('roles', 'bad', 'role.json'));
    expect(warnings[0]).toContain('teleport');
  });

  it('skips a role without an approach', async () => {
    write('writer', 'role.json', { ...valid, approach: undefined });
    expect(await load()).toEqual([]);
    expect(warnings[0]).toContain('no approach');
  });

  it('skips invalid JSON, a missing field, orchestrates and an unknown artifact kind', async () => {
    write('broken', 'role.json', '{ nope');
    write('nameless', 'role.json', { ...valid, name: undefined });
    write('boss', 'role.json', { ...valid, orchestrates: true });
    write('odd', 'role.json', { ...valid, defaultArtifactKind: 'spreadsheet' });
    expect(await load()).toEqual([]);
    expect(warnings).toHaveLength(4);
    for (const id of ['broken', 'nameless', 'boss', 'odd']) expect(warnings.some((text) => text.includes(join('roles', id, 'role.json')))).toBe(true);
  });

  it('skips a role without tools, and says the folder is the id when role.json has one', async () => {
    write('mute', 'role.json', { ...valid, tools: [] });
    write('named', 'role.json', { ...valid, id: 'writer' });
    expect(await load()).toEqual([]);
    expect(warnings.find((text) => text.includes(join('roles', 'mute', 'role.json')))).toBeDefined();
    expect(warnings.find((text) => text.includes(join('roles', 'named', 'role.json')))).toContain('the folder name is the role\'s id, here "named"');
  });
});

describe('custom roles written from Settings', () => {
  const stored = { name: 'Writer', summary: 'Writes the docs.', tools: ['post'], access: 'shell-and-files' as const, approach: 'You are the Writer.' };

  it('writes role.json that loadCustomRoles reads back', async () => {
    await createFsCustomRoles(home).save('writer', stored);
    expect(JSON.parse(readFileSync(join(home, 'roles', 'writer', 'role.json'), 'utf8'))).toEqual(stored);
    expect(await load()).toEqual([{ id: 'writer', ...stored, shared: standardShared }]);
    expect(warnings).toEqual([]);
  });

  it('leaves an approach.md that holds the approach where it is', async () => {
    write('writer', 'approach.md', 'You are the Writer.\n');
    await createFsCustomRoles(home).save('writer', stored);
    expect(JSON.parse(readFileSync(join(home, 'roles', 'writer', 'role.json'), 'utf8'))).not.toHaveProperty('approach');
    expect((await load())[0]?.approach).toBe('You are the Writer.');
  });

  it('deletes by renaming the folder, with its prompt versions, which the loader then skips', async () => {
    const custom = createFsCustomRoles(home, () => new Date('2026-12-12T10:00:00.000Z'));
    await custom.save('writer', stored);
    write('writer', 'v1.md', 'Override');
    await custom.remove('writer');
    expect(readdirSync(join(home, 'roles'))).toEqual(['writer.deleted-2026-12-12T10-00-00-000Z']);
    expect(readdirSync(join(home, 'roles', 'writer.deleted-2026-12-12T10-00-00-000Z')).sort()).toEqual(['role.json', 'v1.md']);
    expect(await load()).toEqual([]);
  });

  it('refuses an id that is no folder name', async () => {
    await expect(createFsCustomRoles(home).save('../x', stored)).rejects.toThrow();
  });
});
