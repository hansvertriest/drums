import type { BuiltInStrategy } from './built-in-strategy.js';

export const leanBuildStrategy: BuiltInStrategy = {
  id: 'lean-build',
  name: 'Lean build',
  whenToUse: 'Building a feature that is already planned or clear: get it built with as few tokens and stops as possible.',
  settings: { autonomy: 3, reviews: 'end', taskSize: 'M' },
  playbook: `Build the feature in as few, well-cut tasks as it takes, and spend reviews where they pay.

- Cut the work into commit-sized tasks: each one a step a reviewer could read as one commit. Merge small neighbouring steps into one task rather than delegating each.
- Paste the part of the plan a task needs into its instruction. Don't send the agent to read a whole plan or scope document.
- Review once, at the end, over the whole feature. Add a review in between only for a step that touches data, sync or storage, where a mistake is expensive to undo.
- Turn the review's findings into one fix task, not one per finding.
- The first time anything needs a look in a browser, have that task commit a check script, scripts/check.mjs, that takes desktop and phone screenshots and reports console errors. Later checks run that script. Browser checks happen at the end only, never in build tasks.
- Don't stop to ask the user between tasks. Ask only for what the plan doesn't settle.`,
};
