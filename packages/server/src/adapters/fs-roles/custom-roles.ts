import { readdir, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { applyOverride, standardShared, type CustomRoles, type RoleDefinition } from '@drums/core';
import { CustomRoleFile, CustomRoleId, MAX_APPROACH_LENGTH, RoleOverrideFile } from '@drums/protocol';
import { z } from 'zod';
import { readText, toJson, writeAtomic } from '../fs-store/files.js';

export interface CustomRoleChecks {
  /** Ids already taken by built-in roles. */
  builtIn: (id: string) => boolean;
  tool: (id: string) => boolean;
  artifactKind: (id: string) => boolean;
  /** Where a skipped role is reported. */
  warn?: (message: string) => void;
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Reads the roles the user wrote by hand. A built-in's folder is left alone: its `role.json` is an
 * override, read by `loadRoleOverrides`. A role that can't be used is skipped with a warning naming its file, so
 * one bad file never stops the server.
 */
export async function loadCustomRoles(home: string, checks: CustomRoleChecks): Promise<RoleDefinition[]> {
  const warn = checks.warn ?? ((text: string) => console.warn(`drums: ${text}`));
  const root = join(home, 'roles');
  const found: RoleDefinition[] = [];
  for (const id of await folders(root)) {
    if (!CustomRoleId.safeParse(id).success) continue;
    const file = join(root, id, 'role.json');
    if (checks.builtIn(id)) continue;
    const text = await readText(file).catch(() => undefined);
    if (text === undefined) continue;
    const skip = (why: string) => warn(`skipped custom role ${file}: ${why}`);
    let parsed: CustomRoleFile;
    try {
      const raw: unknown = JSON.parse(text);
      if (typeof raw === 'object' && raw !== null && 'id' in raw) {
        skip(`remove "id": the folder name is the role's id, here "${id}".`);
        continue;
      }
      parsed = CustomRoleFile.parse(raw);
    } catch (error) {
      skip(error instanceof z.ZodError ? z.prettifyError(error) : message(error));
      continue;
    }
    const unknown = parsed.tools.filter((tool) => !checks.tool(tool));
    if (unknown.length > 0) {
      skip(`unknown tool${unknown.length > 1 ? 's' : ''} ${unknown.join(', ')}.`);
      continue;
    }
    if (parsed.defaultArtifactKind && !checks.artifactKind(parsed.defaultArtifactKind)) {
      skip(`unknown artifact kind ${parsed.defaultArtifactKind}.`);
      continue;
    }
    const approach = parsed.approach ?? (await readText(join(root, id, 'approach.md')))?.trim();
    if (!approach) {
      skip('no approach: set "approach" in role.json or write approach.md beside it.');
      continue;
    }
    if (approach.length > MAX_APPROACH_LENGTH) {
      skip(`the approach is longer than ${MAX_APPROACH_LENGTH} characters.`);
      continue;
    }
    found.push({ id, ...parsed, approach, shared: standardShared });
  }
  return found;
}

export interface RoleOverrideChecks {
  /** The built-in as the code defines it, or undefined for any other id. */
  builtIn: (id: string) => RoleDefinition | undefined;
  tool: (id: string) => boolean;
  artifactKind: (id: string) => boolean;
  /** Where a skipped override is reported. */
  warn?: (message: string) => void;
}

/**
 * The built-in roles as edited in Settings: each `<home>/roles/<builtin>/role.json` applied on top of the
 * code's definition. One that can't be used is skipped with a warning, and that role runs as the code says.
 */
export async function loadRoleOverrides(home: string, checks: RoleOverrideChecks): Promise<RoleDefinition[]> {
  const warn = checks.warn ?? ((text: string) => console.warn(`drums: ${text}`));
  const found: RoleDefinition[] = [];
  for (const id of await folders(join(home, 'roles'))) {
    const builtIn = checks.builtIn(id);
    if (!builtIn) continue;
    const file = join(home, 'roles', id, 'role.json');
    const text = await readText(file).catch(() => undefined);
    if (text === undefined) continue;
    try {
      const override = RoleOverrideFile.parse(JSON.parse(text));
      found.push(applyOverride(builtIn, override, checks));
    } catch (error) {
      warn(`skipped the override of built-in role ${id} in ${file}: ${error instanceof z.ZodError ? z.prettifyError(error) : message(error)}`);
    }
  }
  return found;
}

const folders = async (root: string) =>
  (
    await readdir(root).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return [] as string[];
      throw error;
    })
  ).sort();

/**
 * Writes the roles made in Settings as the same role.json `loadCustomRoles` reads, so they are there
 * again after a restart. Deleting renames the folder to `<id>.deleted-<time>`: nothing is lost, and the
 * loader skips it because a dot can't be in a role id.
 */
export function createFsCustomRoles(home: string, now: () => Date = () => new Date()): CustomRoles {
  const folder = (id: string) => join(home, 'roles', CustomRoleId.parse(id));
  const stamp = () => now().toISOString().replace(/[:.]/g, '-');
  return {
    async save(id, role) {
      // A hand-written role that keeps its approach in approach.md keeps it there.
      const beside = (await readText(join(folder(id), 'approach.md')))?.trim();
      const { approach, ...rest } = CustomRoleFile.parse(role);
      const file: CustomRoleFile = beside !== undefined && beside === approach ? rest : { ...rest, approach };
      await writeAtomic(join(folder(id), 'role.json'), toJson(file));
    },
    async remove(id) {
      await rename(folder(id), `${folder(id)}.deleted-${stamp()}`);
    },
    async saveOverride(id, override) {
      await writeAtomic(join(folder(id), 'role.json'), toJson(RoleOverrideFile.parse(override)));
    },
    async removeOverride(id) {
      // Kept beside it under another name, so an edit undone by mistake can be copied back.
      const file = join(folder(id), 'role.json');
      await rename(file, `${file}.reset-${stamp()}`).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error;
      });
    },
  };
}
