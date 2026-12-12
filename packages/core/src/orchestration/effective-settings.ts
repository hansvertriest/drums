import { inCore, orchestratorOnly, type BlockSource, type MessageBlock } from '../anatomy/block.js';
import type { Autonomy, Budget, ReviewPolicy, StrategySettings, TaskSize, Workspace } from '@drums/protocol';

/** The strategy version a workspace runs, as orchestration gets it: through a narrow dep, never from `strategies/`. */
export interface PinnedStrategy {
  id: string;
  version: number;
  name: string;
  playbook: string;
  settings: StrategySettings;
}

/** What is in force for a workspace. Every setting is read here, and only here. */
export interface EffectiveSettings {
  autonomy: Autonomy;
  reviews: ReviewPolicy;
  maxParallel: number;
  taskSize: TaskSize;
  budget?: Budget | undefined;
}

/** Without a workspace setting or a strategy: plans need your OK, reviews at the end, commit-sized tasks. */
export const FALLBACK = { autonomy: 2, reviews: 'end', taskSize: 'M' } as const;

/** The workspace's own setting wins, then its strategy's, then config (or the fallback). Pure. */
export function effectiveSettings(
  workspace: Pick<Workspace, 'autonomy' | 'budget'>,
  strategy: StrategySettings | undefined,
  config: { maxParallel: number },
): EffectiveSettings {
  const budget = workspace.budget ?? strategy?.budget;
  return {
    autonomy: workspace.autonomy ?? strategy?.autonomy ?? FALLBACK.autonomy,
    reviews: strategy?.reviews ?? FALLBACK.reviews,
    maxParallel: strategy?.maxParallel ?? config.maxParallel,
    taskSize: strategy?.taskSize ?? FALLBACK.taskSize,
    ...(budget ? { budget } : {}),
  };
}

const REVIEWS: Record<ReviewPolicy, string> = {
  end: 'only at the end, one review of the whole job',
  risky: 'after each risky step',
  milestone: 'after each milestone of the plan',
};

const AUTONOMY: Record<Autonomy, string> = {
  1: '1: the user approves the plan and each Coder task, and you stop after each finished task to tell them',
  2: '2: the user approves the plan',
  3: '3: no approvals; you go on by yourself',
};

/** In the orchestrating role's prompt, after its approach. */
export const strategyPart: BlockSource = { id: 'strategy', title: 'Strategy <drums-strategy>', source: inCore('orchestration/effective-settings.ts', 'strategyBlock') };

export const strategyChangedMessage: MessageBlock = {
  id: 'message:drums-strategy-changed',
  title: '<drums-strategy-changed>',
  source: inCore('orchestration/effective-settings.ts', 'strategyBlock'),
  where: 'on-event',
  when: 'the user switches the workspace to another strategy',
  description: 'The new strategy, as in the prompt.',
  appliesTo: orchestratorOnly,
};

/** The strategy as the orchestrator reads it: its settings in words, then its playbook. */
export function strategyBlock(strategy: PinnedStrategy, settings: EffectiveSettings, tag = 'drums-strategy'): string {
  const budget = settings.budget
    ? [settings.budget.costUsd && `$${settings.budget.costUsd}`, settings.budget.minutes && `${settings.budget.minutes} minutes`, settings.budget.tasks && `${settings.budget.tasks} tasks`].filter(Boolean).join(', ')
    : 'none';
  const name = strategy.name.replace(/["<>\n]/g, ' ');
  return [
    `<${tag} name="${name}" version="${strategy.version}">`,
    `Autonomy ${AUTONOMY[settings.autonomy]}.`,
    `Reviews: ${REVIEWS[settings.reviews]}.`,
    `Task size by default: ${settings.taskSize}. Up to ${settings.maxParallel} tasks run at once. Budget: ${budget}.`,
    '',
    strategy.playbook,
    `</${tag}>`,
  ].join('\n');
}
