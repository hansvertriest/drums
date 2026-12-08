/** The public surface of strategies: what the rest of core and the composition root may use. */
export type { BuiltInStrategy } from './builtin/built-in-strategy.js';
export { builtInStrategies, createBuiltInStrategyRegistry, type BuiltInStrategyRegistry } from './builtin/registry.js';
export { createStrategyService, slugOf, type StrategyService } from './strategy-service.js';
export { APPLY, createProposalService, type ApplyOutcome, type ProposalService, type ProposeRequest, type RolePromptAccess } from './proposals.js';
export { textDiff } from './text-diff.js';
