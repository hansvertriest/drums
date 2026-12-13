/** @mechanic turn-checks */
import { createRegistry, type Registry } from '../../registry/registry.js';
import { artifactFileWritten } from './artifact-file-written.js';
import { modelCheckErrors } from './model-check-errors.js';
import { taskNotReported } from './task-not-reported.js';
import type { TurnCheck } from './turn-check.js';
import { uncommittedChanges } from './uncommitted-changes.js';

/** Add a check: one new file in this folder, one line here. */
export const turnChecks: readonly TurnCheck[] = [uncommittedChanges, modelCheckErrors, artifactFileWritten, taskNotReported];

export type TurnCheckRegistry = Registry<TurnCheck>;

export function createTurnCheckRegistry(entries: readonly TurnCheck[] = turnChecks): TurnCheckRegistry {
  return createRegistry('turn check', entries);
}
