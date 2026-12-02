/** A role's whole prompt: its own approach, then the blocks every role shares, in order. */
export const composePrompt = (approach: string, shared: readonly string[]): string => [approach, ...shared].join('\n\n');
