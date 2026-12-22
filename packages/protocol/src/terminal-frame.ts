import { z } from 'zod';

/** A terminal's size in character cells, as xterm.js reports it. */
const Cells = z.number().int().min(1).max(1000);

/**
 * @entity terminal-frame
 * @holds The messages on a session's WebSocket, as JSON text frames. From the browser: input bytes, resize (columns and rows), and restart. From the server: output bytes (the scrollback replay first, marked as such), exit (code, or error text), and a ready marker after the replay.
 * @invariant Shared by server and browser from this one definition.
 * @invariant Output is never parsed or rewritten on the way.
 */
export const TerminalClientFrame = z.discriminatedUnion('type', [
  /** Keystrokes and pastes, as the terminal emulator encodes them. */
  z.object({ type: z.literal('input'), data: z.string().min(1).max(1_000_000) }),
  /** This client's size. The terminal takes the size of the client that was active last. */
  z.object({ type: z.literal('resize'), cols: Cells, rows: Cells }),
  /** Start the session again after it exited or failed. `fresh`: a new conversation instead of resuming the old one. */
  z.object({ type: z.literal('restart'), fresh: z.boolean().optional() }),
]);
export type TerminalClientFrame = z.infer<typeof TerminalClientFrame>;

/** @entity terminal-frame */
export const TerminalServerFrame = z.discriminatedUnion('type', [
  /**
   * Bytes from the terminal, untouched. On every attach (connecting, or a restart) the first frame is one
   * `replay: true` frame with the whole scrollback, possibly empty: the client clears its screen and writes it.
   */
  z.object({ type: z.literal('output'), data: z.string(), replay: z.literal(true).optional() }),
  /** The replay is done; live output follows. */
  z.object({ type: z.literal('ready') }),
  /** The process ended (`code`), or couldn't start (`error`). The socket stays open: `restart` starts it again. */
  z.object({ type: z.literal('exit'), code: z.number().int().optional(), error: z.string().optional() }),
]);
export type TerminalServerFrame = z.infer<typeof TerminalServerFrame>;

/** The WebSocket path of a session's terminal. */
export const terminalPath = (session: string) => `/api/sessions/${encodeURIComponent(session)}/terminal`;
