import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { standardShared, type RoleDefinition } from '@drums/core';
import { MAX_APPROACH_LENGTH, TaskKind } from '@drums/protocol';
import { z } from 'zod';
import { readText } from '../fs-store/files.js';

/** Same rule as the prompt-override folders: the folder name is the role id. */
const RoleFolder = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** `<home>/roles/<id>/role.json`. `approach` may live in `approach.md` beside it instead. */
const RoleFile = z.strictObject({
  name: z.string().trim().min(1),
  summary: z.string().trim().min(1),
  approach: z.string().trim().min(1).max(MAX_APPROACH_LENGTH).optional(),
  tools: z.array(z.string().min(1)).min(1),
  access: z.enum(['tools-only', 'shell-and-files']).optional(),
  needsRepo: z.boolean().optional(),
  handoverNeedsOk: z.boolean().optional(),
  defaultArtifactKind: z.string().min(1).optional(),
  defaultTaskKind: TaskKind.optional(),
});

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
    if (!RoleFolder.test(id)) continue;
    const file = join(root, id, 'role.json');
    const text = await readText(file).catch(() => undefined);
    if (text === undefined) continue;
    const skip = (why: string) => warn(`skipped custom role ${file}: ${why}`);
    if (checks.builtIn(id)) {
      skip(`"${id}" is a built-in role; pick another folder name.`);
      continue;
    }
    let parsed: z.infer<typeof RoleFile>;
    try {
      const raw: unknown = JSON.parse(text);
      if (typeof raw === 'object' && raw !== null && 'id' in raw) {
        skip(`remove "id": the folder name is the role's id, here "${id}".`);
        continue;
      }
      parsed = RoleFile.parse(raw);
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
