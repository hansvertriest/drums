/** A role's whole prompt: its own approach, then extras for this agent (such as its workspace's strategy), then the blocks every role shares. */
export const composePrompt = (approach: string, shared: readonly string[], extras: readonly string[] = []): string =>
  [approach, ...extras.filter((extra) => extra !== ''), ...shared].join('\n\n');
