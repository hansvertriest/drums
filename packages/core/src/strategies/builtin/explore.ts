import type { BuiltInStrategy } from './built-in-strategy.js';

export const exploreStrategy: BuiltInStrategy = {
  id: 'explore',
  name: 'Explore',
  whenToUse: 'An open question or a new idea: compare directions before anything is built.',
  settings: { autonomy: 2, reviews: 'end', taskSize: 'S' },
  playbook: `Widen first, then help the user choose.

- Run pitches and research in parallel: a few genuinely different directions, each from its own task, rather than one direction worked out in depth.
- Delegate no Coder tasks until the user has picked a direction. Sketches and mockups are fine; production code is not.
- Keep each task small and its result short and comparable: the idea, what it would take, what speaks for and against it.
- Finish with one comparison artifact that puts the directions side by side, with a control for the user's choice, and ask them to choose.`,
};
