import { artifactContract } from './artifact-contract.js';
import { readingTheCode, workingTogether } from './working-together.js';

/** The blocks every role shares, built-in or written by the user in `role.json`. */
export const standardShared: readonly string[] = [readingTheCode, workingTogether, artifactContract];
