/**
 * The public surface of agents. `tracking/` and `orchestration/` import from here only, and `agents/`
 * imports neither of them (the folder rule in `tools/eslint/boundaries.js`).
 */
export { createAgentService, type AgentService, type TaskLink } from './agent-service.js';
export type { AgentOpening, HandoverRequest } from './agent-handover.js';
export { createTurnCheckRegistry, turnChecks, type TurnCheckRegistry } from './turn-checks/registry.js';
export type { EndedTurn, TurnCheck, TurnCheckServices } from './turn-checks/turn-check.js';
