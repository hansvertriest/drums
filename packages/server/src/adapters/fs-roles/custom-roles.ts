import { readdir, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { standardShared, type CustomRoles, type RoleDefinition } from '@drums/core';
import { CustomRoleFile, CustomRoleId, MAX_APPROACH_LENGTH } from '@drums/protocol';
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
 * Reads the roles the user wrote by hand. A folder without `role.json` only holds prompt versions of a
 * built-in and is left alone. A role that can't be used is skipped with a warning naming its file, so
 * one bad file never stops the server.
 */
export async function loadCustomRoles(home: string, checks: CustomRoleChecks): Promise<RoleDefinition[]> {
  const warn = checks.warn ?? ((text: string) => console.warn(`drums: ${text}`));
  const root = join(home, 'roles');
  const names = await readdir(root).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return [] as string[];
    throw error;
  });
  const found: RoleDefinition[] = [];
  for (const id of names.sort()) {
    if (!CustomRoleId.safeParse(id).success) continue;
    const file = join(root, id, 'role.json');
    const text = await readText(file).catch(() => undefined);
    if (text === undefined) continue;
    const skip = (why: string) => warn(`skipped custom role ${file}: ${why}`);
    if (checks.builtIn(id)) {
      skip(`"${id}" is a built-in role; pick another folder name.`);
      continue;
    }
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

/**
 * Writes the roles made in Settings as the same role.json `loadCustomRoles` reads, so they are there
 * again after a restart. Deleting renames the folder to `<id>.deleted-<time>`: nothing is lost, and the
 * loader skips it because a dot can't be in a role id.
 */
export function createFsCustomRoles(home: string, now: () => Date = () => new Date()): CustomRoles {
  const folder = (id: string) => join(home, 'roles', CustomRoleId.parse(id));
  return {
    async save(id, role) {
      // A hand-written role that keeps its approach in approach.md keeps it there.
      const beside = (await readText(join(folder(id), 'approach.md')))?.trim();
      const { approach, ...rest } = CustomRoleFile.parse(role);
      const file: CustomRoleFile = beside !== undefined && beside === approach ? rest : { ...rest, approach };
      await writeAtomic(join(folder(id), 'role.json'), toJson(file));
    },
    async remove(id) {
      await rename(folder(id), `${folder(id)}.deleted-${now().toISOString().replace(/[:.]/g, '-')}`);
    },
  };
}
