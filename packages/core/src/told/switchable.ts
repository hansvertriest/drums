/** Overview sections drums' own flow needs: the agent must know the goal, who it is and its branch. */
export const FIXED_BLOCKS: readonly string[] = ['overview:goal', 'overview:you', 'overview:branch'];

/** Only blocks drums adds per turn can be switched off; the system prompt is fixed when a session starts. */
const SWITCHABLE_PREFIXES = ['overview:', 'model-rules:', 'nudge:'];

/** A block drums adds per turn, switchable or not. */
export const isPerTurn = (id: string) => SWITCHABLE_PREFIXES.some((prefix) => id.startsWith(prefix));

export const isSwitchable = (id: string) => isPerTurn(id) && !FIXED_BLOCKS.includes(id);

/** What a workspace leaves out of its turns. Read where each turn is built, so a change counts from the next one. */
export const blocksOff = (workspace: { blocksOff?: readonly string[] | undefined } | undefined): ReadonlySet<string> => new Set(workspace?.blocksOff ?? []);

