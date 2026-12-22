import type { TerminalSpec } from './terminal-host.js';

/** What a session's terminal starts with. */
export interface ClaudeStart {
  /** The uuid drums chose for the conversation. */
  claudeSessionId: string;
  /** Where it runs: an absolute, existing folder. */
  folder: string;
  /** Carry on the conversation Claude Code already has under this id, instead of beginning it. */
  resume: boolean;
  /** What to say first, for a new conversation. */
  first?: string;
}

/**
 * @mechanic claude-code-cli
 * The installed Claude Code CLI as drums runs it.
 */
export interface ClaudeCodeCli {
  /** The command that starts or resumes a conversation. Throws if there is no Claude Code to run. */
  spawnSpec(start: ClaudeStart): TerminalSpec;
  /** True if Claude Code has a transcript of this conversation, so it can be resumed. */
  hasTranscript(claudeSessionId: string, folder: string): Promise<boolean>;
}
