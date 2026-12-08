import type { StrategySettings } from '@drums/protocol';
import { describe, expect, it } from 'vitest';
import { effectiveSettings, strategyBlock } from './effective-settings.js';

const strategy: StrategySettings = { autonomy: 3, reviews: 'risky', maxParallel: 5, taskSize: 'S', budget: { costUsd: 10 } };
const config = { maxParallel: 3 };

describe('effectiveSettings', () => {
  it.each([
    ['nothing set: the fallback and config', {}, undefined, { autonomy: 2, reviews: 'end', maxParallel: 3, taskSize: 'M' }],
    ['the strategy over the fallback and config', {}, strategy, { autonomy: 3, reviews: 'risky', maxParallel: 5, taskSize: 'S', budget: { costUsd: 10 } }],
    ['the workspace over the strategy', { autonomy: 1 as const, budget: { tasks: 4 } }, strategy, { autonomy: 1, reviews: 'risky', maxParallel: 5, taskSize: 'S', budget: { tasks: 4 } }],
    ['a strategy without maxParallel or budget', {}, { autonomy: 2 as const, reviews: 'end' as const, taskSize: 'L' as const }, { autonomy: 2, reviews: 'end', maxParallel: 3, taskSize: 'L' }],
  ] as const)('%s', (_name, workspace, settings, expected) => {
    expect(effectiveSettings(workspace, settings, config)).toEqual(expected);
  });
});

describe('strategyBlock', () => {
  it('puts the settings in words before the playbook', () => {
    const block = strategyBlock({ id: 'lean', version: 2, name: 'Lean "build"', playbook: 'Ship small.', settings: strategy }, effectiveSettings({}, strategy, config));
    expect(block).toBe(
      [
        '<drums-strategy name="Lean  build " version="2">',
        'Autonomy 3: no approvals; you go on by yourself.',
        'Reviews: after each risky step.',
        'Task size by default: S. Up to 5 tasks run at once. Budget: $10.',
        '',
        'Ship small.',
        '</drums-strategy>',
      ].join('\n'),
    );
  });
});
