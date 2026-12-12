import { describe, expect, it } from 'vitest';
import { createArtifactKindRegistry } from '../artifacts/registry.js';
import { ConflictError, InvalidError, NotFoundError } from '../errors.js';
import { createMemoryCustomRoles } from '../testing/memory-custom-roles.js';
import { createMemoryRolePrompts } from '../testing/memory-role-prompts.js';
import { createToolRegistry } from '../tools/registry.js';
import { createCustomRoleService } from './custom-role-service.js';
import { createRoleRegistry, missingRole } from './registry.js';
import { createRolePromptService } from './role-prompt-service.js';
import { coderRole } from './coder.js';
import { orchestratorRole } from './orchestrator.js';
import { settingsOf } from './role-definition.js';
import { standardShared } from './shared.js';

const setup = () => {
  const roles = createRoleRegistry();
  const store = createMemoryCustomRoles();
  const rolePrompts = createRolePromptService({ roles, prompts: createMemoryRolePrompts() });
  const service = createCustomRoleService({ roles, store, tools: createToolRegistry(), artifactKinds: createArtifactKindRegistry(), rolePrompts });
  return { roles, store, service, rolePrompts };
};

const request = { name: 'Tech Writer', summary: 'Writes the docs.', approach: '  You write docs.  ', tools: ['post', 'artifact_create', 'post'] };

describe('the role registry', () => {
  const writer = { id: 'writer', name: 'Writer', summary: 'W', approach: 'A', shared: standardShared, tools: ['post'] };

  it('adds, replaces and removes custom roles, and keeps built-ins as they are', () => {
    const roles = createRoleRegistry();
    roles.add(writer);
    expect(roles.has('writer')).toBe(true);
    expect(roles.list().map((role) => role.id)).toContain('writer');
    expect(roles.isBuiltIn('writer')).toBe(false);
    expect(() => roles.add(writer)).toThrow('Duplicate role: writer');
    roles.replace({ ...writer, name: 'Scribe' });
    expect(roles.get('writer').name).toBe('Scribe');
    roles.remove('writer');
    expect(roles.has('writer')).toBe(false);
    expect(roles.get('writer')).toEqual(missingRole('writer'));

    expect(roles.isBuiltIn('coder')).toBe(true);
    expect(() => roles.add({ ...writer, id: 'coder' })).toThrow();
    expect(() => roles.replace({ ...writer, id: 'coder' })).toThrow('built in');
    expect(() => roles.override(writer)).toThrow('not built in');
    roles.override({ ...coderRole, name: 'Builder' });
    expect(roles.get('coder').name).toBe('Builder');
    expect(roles.isOverridden('coder')).toBe(true);
    expect(roles.original('coder')).toBe(coderRole);
    roles.restore('coder');
    expect(roles.get('coder')).toBe(coderRole);
    expect(roles.isOverridden('coder')).toBe(false);
    expect(() => roles.remove('coder')).toThrow('built in');
    expect(() => roles.remove('nobody')).toThrow('Unknown role');
  });
});

describe('custom roles made in Settings', () => {
  it('creates a role with an id from its name, stores it, and lists it right away', async () => {
    const { roles, store, service, rolePrompts } = setup();
    const created = await service.create(request);
    expect(created).toMatchObject({ id: 'tech-writer', name: 'Tech Writer', version: 0, approach: 'You write docs.', builtIn: false, definition: { name: 'Tech Writer', summary: 'Writes the docs.', tools: ['post', 'artifact_create'] } });
    expect(store.saved.get('tech-writer')).toEqual({ name: 'Tech Writer', summary: 'Writes the docs.', tools: ['post', 'artifact_create'], approach: 'You write docs.' });
    expect(roles.list().map((role) => role.id)).toContain('tech-writer');
    expect(roles.get('tech-writer').shared).toBe(standardShared);
    expect((await rolePrompts.list()).find((role) => role.id === 'coder')).toMatchObject({ builtIn: true });
    expect((await rolePrompts.list()).find((role) => role.id === 'coder')).toMatchObject({ overridden: false, definition: { name: 'Coder', tools: coderRole.tools } });
  });

  it('takes a given id, and refuses one that is invalid, reserved, built in or taken', async () => {
    const { service } = setup();
    expect((await service.create({ ...request, id: 'docs' })).id).toBe('docs');
    await expect(service.create({ ...request, id: 'Bad Id' })).rejects.toThrow(InvalidError);
    await expect(service.create({ ...request, id: 'options' })).rejects.toThrow(InvalidError);
    await expect(service.create({ ...request, id: 'coder' })).rejects.toThrow(ConflictError);
    await expect(service.create({ ...request, id: 'docs' })).rejects.toThrow(ConflictError);
    expect((await service.create({ ...request, name: '!!!' })).id).toBe('role');
  });

  it('refuses unknown tools, no tools, an unknown artifact kind and an empty approach, and stores nothing', async () => {
    const { roles, store, service } = setup();
    await expect(service.create({ ...request, tools: ['post', 'nope'] })).rejects.toThrow('Unknown tool nope.');
    await expect(service.create({ ...request, tools: [] })).rejects.toThrow('at least one tool');
    await expect(service.create({ ...request, defaultArtifactKind: 'pdf' })).rejects.toThrow('Unknown artifact kind pdf.');
    await expect(service.create({ ...request, approach: '   ' })).rejects.toThrow('empty');
    expect(store.saved.size).toBe(0);
    expect(roles.has('tech-writer')).toBe(false);
  });

  it('updates a custom role\'s definition and keeps its approach', async () => {
    const { roles, store, service } = setup();
    await service.create(request);
    const updated = await service.update('tech-writer', { name: 'Docs', summary: 'Docs.', tools: ['post'], access: 'shell-and-files', needsRepo: true });
    expect(updated).toMatchObject({ name: 'Docs', approach: 'You write docs.', definition: { tools: ['post'], access: 'shell-and-files', needsRepo: true } });
    expect(roles.get('tech-writer')).toMatchObject({ name: 'Docs', access: 'shell-and-files', approach: 'You write docs.' });
    expect(store.saved.get('tech-writer')?.approach).toBe('You write docs.');
    await expect(service.update('nobody', { name: 'C', summary: 'C', tools: ['post'] })).rejects.toThrow(NotFoundError);
  });

  it('deletes a custom role, and never a built-in', async () => {
    const { roles, store, service } = setup();
    await service.create(request);
    await service.remove('tech-writer');
    expect(store.removed).toEqual(['tech-writer']);
    expect(roles.has('tech-writer')).toBe(false);
    await expect(service.remove('coder')).rejects.toThrow(InvalidError);
    await expect(service.remove('tech-writer')).rejects.toThrow(NotFoundError);
  });

  it('offers the tools with their first line, the access options, task kinds and artifact kinds', () => {
    const options = setup().service.options();
    expect(options.tools.find((tool) => tool.id === 'post')?.description).toBe('Post a note in your thread: the only way to say something the user will read as a message.');
    expect(options.access).toEqual(['tools-only', 'shell-and-files']);
    expect(options.taskKinds).toContain('build');
    expect(options.artifactKinds).toEqual(['html', 'branch-map']);
  });
});

describe('built-in roles edited in Settings', () => {
  const coder = settingsOf(coderRole);

  it('saves only what differs as an override, applies it, and resets to the code', async () => {
    const { roles, store, service } = setup();
    const updated = await service.update('coder', { ...coder, name: 'Builder', tools: [...coder.tools, 'delegate'], handoverNeedsOk: false });
    expect(store.overrides.get('coder')).toEqual({ name: 'Builder', tools: [...coderRole.tools, 'delegate'], handoverNeedsOk: false });
    expect(updated).toMatchObject({ builtIn: true, overridden: true, name: 'Builder', definition: { name: 'Builder', handoverNeedsOk: false } });
    expect(roles.get('coder')).toMatchObject({ name: 'Builder', approach: coderRole.approach, shared: coderRole.shared, needsRepo: true });
    expect(roles.get('coder').tools).toContain('delegate');

    const reset = await service.resetDefinition('coder');
    expect(store.overrides.has('coder')).toBe(false);
    expect(reset).toMatchObject({ overridden: false, name: 'Coder' });
    expect(roles.get('coder')).toBe(coderRole);
  });

  it('drops the override when the details match the code again, and takes away a default with null', async () => {
    const { roles, store, service } = setup();
    await service.update('coder', { ...coder, summary: 'Other.' });
    await service.update('coder', coder);
    expect(store.overrides.has('coder')).toBe(false);
    expect(roles.isOverridden('coder')).toBe(false);
    const architect = settingsOf(roles.get('architect'));
    await service.update('architect', { ...architect, defaultTaskKind: undefined });
    expect(store.overrides.get('architect')).toEqual({ defaultTaskKind: null });
    expect(roles.get('architect').defaultTaskKind).toBeUndefined();
    expect(roles.get('architect').writesDesigns).toBe(true);
  });

  it("refuses to take away the orchestrator's tools or access, but lets it gain tools", async () => {
    const { roles, store, service, rolePrompts } = setup();
    const orchestrator = settingsOf(orchestratorRole);
    await expect(service.update('orchestrator', { ...orchestrator, tools: orchestrator.tools.filter((tool) => tool !== 'delegate') })).rejects.toThrow('delegate');
    await expect(service.update('orchestrator', { ...orchestrator, access: 'tools-only' })).rejects.toThrow(InvalidError);
    expect(store.overrides.size).toBe(0);
    await service.update('orchestrator', { ...orchestrator, tools: [...orchestrator.tools, 'impact'] });
    expect(roles.get('orchestrator').tools).toContain('impact');
    expect(roles.get('orchestrator').orchestrates).toBe(true);
    expect(await rolePrompts.get('orchestrator')).toMatchObject({ lockedTools: orchestratorRole.tools, lockedAccess: 'shell-and-files' });
    expect(await rolePrompts.get('coder')).not.toHaveProperty('lockedTools');
    expect(await rolePrompts.get('architect')).toMatchObject({ lockedTools: ['model_element', 'impact'], lockedAccess: 'shell-and-files' });
    const architect = settingsOf(roles.get('architect'));
    await expect(service.update('architect', { ...architect, tools: architect.tools.filter((tool) => tool !== 'model_element') })).rejects.toThrow('model_element');
  });

  it('checks tools like a custom role, and resets only built-ins', async () => {
    const { service } = setup();
    await expect(service.update('coder', { ...coder, tools: [] })).rejects.toThrow('at least one tool');
    await expect(service.update('coder', { ...coder, tools: ['nope'] })).rejects.toThrow('Unknown tool nope.');
    await service.create(request);
    await expect(service.resetDefinition('tech-writer')).rejects.toThrow(InvalidError);
    await expect(service.resetDefinition('nobody')).rejects.toThrow(NotFoundError);
  });
});
