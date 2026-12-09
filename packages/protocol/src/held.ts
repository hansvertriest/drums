import { z } from 'zod';
import { AgentId, ArtifactId, RepoName, VersionNumber } from './ids.js';

/**
 * A message or Send group for an agent that was running when it was sent (spec §5.2). It goes out
 * when that agent's turn ends: all held messages for one agent together, in order, as one message.
 * Held messages live in memory only: a restart drops them, and a held Send's answers and comments
 * are then simply pending again.
 */
export const HeldMessage = z.object({
  id: z.string().min(1),
  /** Who it is held for. */
  agent: AgentId,
  at: z.iso.datetime(),
  /** `message` from the composer, `feedback` from Send. */
  kind: z.enum(['message', 'feedback']),
  /** The composer's text, or Send's overall note. */
  text: z.string().optional(),
  /** For Send: the answered artifact versions it carries. */
  items: z.array(z.object({ artifact: ArtifactId, version: VersionNumber })).optional(),
  /** For Send: the repos whose code comments it carries. */
  repos: z.array(RepoName).optional(),
});
export type HeldMessage = z.infer<typeof HeldMessage>;
