import type { TerminalServerFrame } from '@drums/protocol';

/** What to run: a program and its arguments, never a shell command line. */
export interface TerminalSpec {
  /** An absolute path to an executable. */
  file: string;
  args: string[];
  /** The folder it runs in. */
  cwd: string;
  /** Its whole environment. */
  env: Record<string, string>;
}

/** How a terminal's process ended: with an exit code, or by failing to start or run (`error`). */
export type TerminalExit = { code: number; signal?: number } | { error: string };

/** One attached viewer, such as a browser's WebSocket. */
export interface TerminalClient {
  send(frame: TerminalServerFrame): void;
}

/** A client's hold on a terminal: what it types and its size. Each call also makes it the active client. */
export interface TerminalAttachment {
  input(data: string): void;
  resize(cols: number, rows: number): void;
  /** Lets go: the terminal goes on running. */
  detach(): void;
}

/**
 * @mechanic terminal-host
 * Long-lived pseudo-terminals keyed by session, each shared with any number of clients.
 */
export interface TerminalHost {
  /**
   * Starts a process from `spec` under `key` unless one runs; `exited` is told once when the one it started ends.
   * True if it started one. Throws if the process can't be started.
   */
  ensure(key: string, spec: TerminalSpec, exited: (exit: TerminalExit) => void): boolean;
  /** Sends the client the scrollback (one `replay` frame) and `ready`, then live output. Throws if nothing runs under `key`. */
  attach(key: string, client: TerminalClient): TerminalAttachment;
  /** Ends the process, if one runs. Its `exited` is still told. */
  kill(key: string): void;
  running(key: string): boolean;
  /** The process id of what runs under `key`, if anything does. */
  pid(key: string): number | undefined;
  /**
   * Ends every process, for shutdown: a hang-up first, so each can flush, then a kill for what is still there after
   * `graceMs`. Settles once all have exited, or been killed.
   */
  killAll(graceMs?: number): Promise<void>;
}
