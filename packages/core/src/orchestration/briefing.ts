import { inCore, orchestratorOnly, type MessageBlock } from '../anatomy/block.js';
import type { Decision, Task } from '@drums/protocol';
import { escapeXml } from '../text/escape-xml.js';
import { taskBoard } from './task-board.js';

/** How many recent decisions a fresh session of the orchestrator reads. */
export const BRIEFING_DECISIONS = 30;

export const briefingMessage: MessageBlock = {
  id: 'message:drums-briefing',
  title: '<drums-briefing>',
  source: inCore('orchestration/briefing.ts', 'formatBriefing'),
  where: 'on-event',
  when: 'after the orchestrator\'s session starts fresh',
  description: `The task board and its last ${BRIEFING_DECISIONS} decisions.`,
  appliesTo: orchestratorOnly,
};

/**
 * What the orchestrator needs after its session starts fresh, having lost its conversation: where every
 * task stands and what it decided lately. The overview has the rest.
 */
export function formatBriefing(
  tasks: readonly Task[],
  decisions: readonly Decision[],
  nameOf: (agent: string) => string,
  waitsOnUser: (task: Task) => boolean = () => false,
): string {
  const board = taskBoard(tasks, nameOf, [], waitsOnUser).map((entry) => {
    const extra = [entry.parent && `under ${entry.parent}`, entry.agent && `by ${entry.agent}`, entry.retryOf && `retries ${entry.retryOf}`, entry.withUser && 'waits on the user'].filter(Boolean).join(', ');
    const outcome = entry.result ?? entry.failure;
    return `    - ${entry.id} [${entry.status}] ${escapeXml(entry.title)} (${escapeXml(entry.role)}${extra ? `, ${escapeXml(extra)}` : ''})${outcome ? `: ${escapeXml(outcome.replace(/\s+/g, ' '))}` : ''}`;
  });
  const recent = decisions.slice(-BRIEFING_DECISIONS).map((d) => `    - ${escapeXml(d.decision)}${d.task ? ` (${d.task})` : ''}: ${escapeXml(d.reason)}`);
  return [
    '<drums-briefing>',
    '  Your session started fresh. This is where things stand; your earlier messages are gone.',
    '  tasks:',
    ...(board.length > 0 ? board : ['    none yet']),
    '  recent decisions:',
    ...(recent.length > 0 ? recent : ['    none yet']),
    '</drums-briefing>',
  ].join('\n');
}
