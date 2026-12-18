import type { PromptPartWhere } from '@drums/protocol';
import type { RoleDefinition } from '../roles/role-definition.js';

/** Where a piece of text lives in the code, for the anatomy: `packages/core/src/<file> → <export>`. */
export const inCore = (file: string, name: string) => `packages/core/src/${file} → ${name}`;

/**
 * A piece of text drums adds to what an agent reads, described next to its definition so the
 * anatomy (Settings → Role prompts) can't drift from the code.
 */
export interface BlockSource {
  /** Stable: per-workspace switches and per-turn recording key on it. */
  id: string;
  title: string;
  source: string;
}

/** A fixed block of text, such as a shared prompt block. */
export interface TextBlock extends BlockSource {
  text: string;
}

type RoleFlags = Pick<RoleDefinition, 'orchestrates' | 'needsRepo' | 'talksToUser'>;

/** A message format drums sends: when it comes and what it carries. Its content is built per event. */
export interface MessageBlock extends BlockSource {
  where: Extract<PromptPartWhere, 'every-turn' | 'on-event'>;
  when: string;
  description: string;
  /** Text it always carries, when it has some. */
  text?: string;
  /** The roles that can get it. Every role without it. */
  appliesTo?(role: RoleFlags): boolean;
}

export const orchestratorOnly = (role: RoleFlags) => role.orchestrates === true;
export const notOrchestrator = (role: RoleFlags) => role.orchestrates !== true;
export const talksToUser = (role: RoleFlags) => role.talksToUser === true;
