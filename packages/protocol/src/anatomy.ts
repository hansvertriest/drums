import { z } from 'zod';
import { RoleId } from './ids.js';
import { PromptVersion } from './role.js';

/**
 * What kind of text a part is: `editable` in Settings, `locked` text from code, `automatic` text drums
 * builds or adds on a condition, or `protocol`, the message formats drums and the agent talk in.
 */
export const PromptPartKind = z.enum(['editable', 'locked', 'automatic', 'protocol']);
export type PromptPartKind = z.infer<typeof PromptPartKind>;

/** Where the agent gets it: in its system prompt, with every message, at the end of a turn, or when something happens. */
export const PromptPartWhere = z.enum(['prompt', 'every-turn', 'end-of-turn', 'on-event']);
export type PromptPartWhere = z.infer<typeof PromptPartWhere>;

const PromptPartFields = z.object({
  /** Stable: per-workspace switches and per-turn recording key on it. */
  id: z.string(),
  title: z.string(),
  kind: PromptPartKind,
  where: PromptPartWhere,
  /** The condition, in words. */
  when: z.string(),
  /** Where to change it: a file and its export, such as `packages/core/src/code/model.ts → MODEL_BUILDING_RULES`. */
  source: z.string(),
  /** The full text, where it is static. */
  text: z.string().optional(),
  /** What it carries, where the text is built per agent or per event. */
  description: z.string().optional(),
  /** Characters / 4, of `text` (and of the items' for a group). 0 without static text. */
  approxTokens: z.number().int().nonnegative(),
  /** Sent only for a repo with `@mechanic`/`@entity` tags or a design. */
  needsModel: z.boolean().optional(),
  /** Whether the agent gets it in this preview: false for a `needsModel` part when the repo has no model. */
  sent: z.boolean(),
  /** A per-turn block a workspace can switch off. Absent: it can't be. */
  switchable: z.boolean().optional(),
});

export const PromptPartItem = PromptPartFields;
export type PromptPartItem = z.infer<typeof PromptPartItem>;

export const PromptPart = PromptPartFields.extend({ items: z.array(PromptPartItem).optional() });
export type PromptPart = z.infer<typeof PromptPart>;

/** `GET /api/roles/:id/anatomy?modelAware=true|false`: everything an agent of the role gets, in the order it gets it. */
export const PromptAnatomy = z.object({
  role: RoleId,
  /** The approach version new agents start with. */
  version: PromptVersion,
  /** Previewed for a repo with tags or a design. */
  modelAware: z.boolean(),
  parts: z.array(PromptPart),
  /** Of the parts sent, with static text. */
  approxTokens: z.number().int().nonnegative(),
});
export type PromptAnatomy = z.infer<typeof PromptAnatomy>;
