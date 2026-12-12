import type { TextBlock } from '../anatomy/block.js';
import { readingTheModelBlock } from './architect.js';
import { artifactContract, artifactContractBlock } from './artifact-contract.js';
import { readingTheCode, readingTheCodeBlock, workingTogether, workingTogetherBlock } from './working-together.js';

/** The blocks every role shares, built-in or written by the user in `role.json`. */
export const standardShared: readonly string[] = [readingTheCode, workingTogether, artifactContract];

/** Every block a role's `shared` can hold, with where it is defined. */
export const sharedBlocks: readonly TextBlock[] = [readingTheCodeBlock, readingTheModelBlock, workingTogetherBlock, artifactContractBlock];
