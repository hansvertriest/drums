import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import type { TurnUsage } from '@drums/protocol';

type Result = Extract<SDKMessage, { type: 'result' }>;

interface Totals {
  costUsd: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
}

/** The running totals a result carries: cost and tokens of every model call so far in this query. */
function totalsOf(result: Result): Totals {
  const models = Object.values(result.modelUsage ?? {});
  const sum = (pick: (m: (typeof models)[number]) => number) => models.reduce((n, m) => n + (pick(m) || 0), 0);
  return {
    costUsd: result.total_cost_usd || 0,
    inputTokens: sum((m) => m.inputTokens),
    outputTokens: sum((m) => m.outputTokens),
    cacheReadTokens: sum((m) => m.cacheReadInputTokens),
    cacheCreationTokens: sum((m) => m.cacheCreationInputTokens),
  };
}

const KEYS = ['costUsd', 'inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheCreationTokens'] as const;

/**
 * Turns the SDK's running totals into what each turn cost. A streaming session's result carries the
 * total so far, so a turn is the difference from the one before.
 *
 * A resumed session starts from totals its transcript saved, which this session never saw: its first
 * turn can't be told apart from the earlier ones, so it reports no usage and only sets the baseline.
 * The same goes for a result whose totals went down (a crash may report zeroes).
 */
export function createUsageMeter({ resumed }: { resumed: boolean }) {
  let last: Totals | undefined = resumed ? undefined : { costUsd: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0 };
  return {
    measure(result: Result): TurnUsage | undefined {
      const now = totalsOf(result);
      const before = last;
      last = now;
      if (!before || KEYS.some((key) => now[key] < before[key])) return undefined;
      return {
        costUsd: Math.max(0, now.costUsd - before.costUsd),
        inputTokens: now.inputTokens - before.inputTokens,
        outputTokens: now.outputTokens - before.outputTokens,
        cacheReadTokens: now.cacheReadTokens - before.cacheReadTokens,
        cacheCreationTokens: now.cacheCreationTokens - before.cacheCreationTokens,
        durationMs: Math.max(0, Math.round(result.duration_ms || 0)),
        numTurns: Math.max(0, Math.round(result.num_turns || 0)),
      };
    },
  };
}
