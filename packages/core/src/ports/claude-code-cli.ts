import type { OneOffSessionActivity } from '@drums/protocol';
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
 * What a conversation's transcript says so far: everything a session shows that only Claude Code knows.
 * Each field is absent while the transcript doesn't tell.
 */
export interface TranscriptFacts {
  /** Summed over the model calls, each counted once. */
  tokens: { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheCreationTokens: number };
  /** Prompts the user sent. */
  turns: number;
  /** The last total Claude Code wrote down: the conversation cost at least this much. */
  costUsd?: number;
  /** The user's first prompt, as typed. */
  firstPrompt?: string;
  /** The time of the latest message, either way. */
  lastActiveAt?: string;
  /** Best effort: is a turn under way, or is Claude Code waiting for the user? */
  activity?: OneOffSessionActivity;
}

/** A transcript being followed. */
export interface TranscriptWatch {
  /** Reads what was added once more, tells it, and stops following. */
  stop(): Promise<void>;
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
  /**
   * Follows the conversation's transcript, which may not exist yet, and tells `changed` the facts each time they
   * change: at most about once a second, with the id of the conversation they are of. Facts whose `changed` rejects
   * are told again on the next look.
   *
   * With the `pid` of the Claude Code process that runs it, it follows that process to whichever conversation it
   * moves to: `/clear` and an in-terminal `/resume` carry on under another id, and facts told with that id mean the
   * terminal now runs that conversation.
   */
  watch(claudeSessionId: string, folder: string, changed: (facts: TranscriptFacts, claudeSessionId: string) => Promise<void> | void, pid?: number): TranscriptWatch;
}
