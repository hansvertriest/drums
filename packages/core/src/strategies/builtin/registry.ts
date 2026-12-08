import { createRegistry, type Registry } from '../../registry/registry.js';
import type { BuiltInStrategy } from './built-in-strategy.js';
import { defaultStrategy } from './default.js';

/** Add a built-in strategy: one new file in this folder, one line here. */
export const builtInStrategies: readonly BuiltInStrategy[] = [defaultStrategy];

export type BuiltInStrategyRegistry = Registry<BuiltInStrategy>;

export function createBuiltInStrategyRegistry(entries: readonly BuiltInStrategy[] = builtInStrategies): BuiltInStrategyRegistry {
  return createRegistry('strategy', entries);
}
