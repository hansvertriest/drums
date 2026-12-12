import type { ImpactResult } from '@drums/core';
import { query, queryMarkdown, type Index, type NodeImpact, type QueryResult } from 'dyffle';

/** The node itself, the nodes on either side of it, and a class's members. */
const nodeIds = (impact: NodeImpact): string[] => [
  impact.node.id,
  ...impact.callers.touched,
  ...impact.callers.untouched,
  ...impact.calls,
  ...(impact.members ?? []).flatMap(nodeIds),
];

/** The node ids a result names, so drums can say which mechanism owns each. */
function symbolsOf(result: QueryResult): string[] {
  const ids =
    'candidates' in result
      ? result.candidates.map(({ id }) => id)
      : 'node' in result
        ? nodeIds(result)
        : 'file' in result
          ? result.symbols.flatMap(nodeIds)
          : [
              ...result.summary.danglingReferences.flatMap(({ from, to }) => [from, to]),
              ...result.summary.signatureChanges.flatMap(({ id, callersOutsidePr }) => [id, ...callersOutsidePr]),
              ...result.summary.untested,
            ];
  return [...new Set(ids)];
}

/** `query` throws on a target nothing matches, or on a summary of an index without checks: an answer for the agent, not a crash. */
export function impactOf(index: Index, target?: string): ImpactResult {
  try {
    const result = query(index, target);
    return { status: 'candidates' in result ? 'ambiguous' : 'found', markdown: queryMarkdown(result), symbols: symbolsOf(result) };
  } catch (error) {
    return { status: 'not-found', message: error instanceof Error ? error.message : String(error) };
  }
}
