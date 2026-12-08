import { describe, expect, it } from 'vitest';
import { effectiveSettings, strategyBlock } from './orchestration/effective-settings.js';
import { composePrompt } from './roles/compose-prompt.js';
import { orchestratorRole } from './roles/orchestrator.js';
import { createBuiltInStrategyRegistry } from './strategies/builtin/registry.js';

const registry = createBuiltInStrategyRegistry();

describe('the built-in strategies', () => {
  it('are Lean build, Deep technical and Explore, with default kept but hidden', () => {
    expect(registry.list().map((s) => [s.id, s.hidden === true])).toEqual([
      ['lean-build', false],
      ['deep-technical', false],
      ['explore', false],
      ['default', true],
    ]);
  });

  it.each(['lean-build', 'deep-technical', 'explore'])("compose the orchestrator's prompt for %s", (id) => {
    const strategy = registry.get(id);
    const block = strategyBlock({ id, version: 0, name: strategy.name, playbook: strategy.playbook, settings: strategy.settings }, effectiveSettings({}, strategy.settings, { maxParallel: 3 }));
    expect(composePrompt(orchestratorRole.approach, orchestratorRole.shared, [block])).toMatchSnapshot();
  });
});
