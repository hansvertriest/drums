import type { BuiltInStrategy } from './built-in-strategy.js';

export const deepTechnicalStrategy: BuiltInStrategy = {
  id: 'deep-technical',
  name: 'Deep technical',
  whenToUse: 'Hard or risky technical work where the user wants to understand and decide each step: architecture, migrations, unfamiliar code.',
  settings: { autonomy: 1, reviews: 'risky', taskSize: 'S' },
  playbook: `Go step by step, and keep the user able to follow and decide.

- Research and design before code: have the existing code and the options looked into first, and write the design down in an artifact.
- Before each real decision, present two or three options with their trade-offs, and let the user choose. Log the choice with decide.
- Keep tasks small, so each result can be read and checked on its own.
- After each risky step (data, migrations, security, shared interfaces), delegate a review before building on it.
- After each finished task, explain the result to the user in plain words: what changed, what it means, and what comes next.`,
};
