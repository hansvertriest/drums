import { describe, expect, it } from 'vitest';
import { composePrompt } from './compose-prompt.js';
import { roles } from './registry.js';

describe('composePrompt', () => {
  it('joins the approach and the shared blocks with a blank line', () => {
    expect(composePrompt('A', ['B', 'C'])).toBe('A\n\nB\n\nC');
  });

  // The built-in prompts must stay exactly what they were before approach and shared were split.
  it.each(roles.map((role) => [role.id, role] as const))('keeps the built-in prompt of %s', (_id, role) => {
    expect(composePrompt(role.approach, role.shared)).toMatchSnapshot();
  });
});
