/**
 * @mechanic terminal-host
 * @responsibility Run long-lived pseudo-terminal processes on the server, keyed by session, and share each with any number of attached clients.
 * @hides A server adapter behind a core port, and with `node-pty.ts` the only code that touches node-pty, which it loads on its own so that a missing native build fails only spawning ("terminal support isn't built"), not drums. Hides spawning a given file with given arguments directly (never through a shell), the bounded scrollback ring of about 1 MB replayed to every new client (cut at a clean point: past a line break, or else at an escape sequence, never inside a surrogate pair), fanning output out to several clients, resizing to whichever client was active last, the idle release (kill after 15 minutes with no input, no output and no client attached), signalling the process's whole group (a hang-up, then SIGKILL after a grace period; at shutdown all of them at once, then SIGKILL to every group once all have exited or 2 s have passed, so nothing they started outlives drums), and turning process exit into an exit code. It knows nothing about Claude Code.
 * @interface Port `TerminalHost`: `ensure(key, spec, exited)` starts a process unless one runs; `attach(key, client)` replays the scrollback, then streams output and takes the client's input and size; `kill(key)`, `running(key)`, `pid(key)`, and `killAll()` for shutdown, which settles once every process has exited or been SIGKILLed. It tells the owner when a process it started has exited (code or error).
 * @dependsOn terminal, terminal-frame
 * @rejected Running each session inside tmux or screen: an extra system dependency and a second terminal layer. One pty per browser connection: a reload or a sleeping phone would kill the session.
 */
import type { Clock, TerminalAttachment, TerminalClient, TerminalHost, TerminalSpec } from '@drums/core';

/** About 1 MB of output (counted in UTF-16 units), replayed to each client that attaches. */
export const SCROLLBACK_LIMIT = 1_000_000;
/** How long a terminal with no client attached may sit without input or output before it is killed. */
export const TERMINAL_IDLE_MS = 15 * 60_000;
/** How long a killed process gets to exit on SIGHUP before it gets SIGKILL. */
const KILL_GRACE_MS = 5_000;
/** At shutdown, how long every process gets to exit on SIGHUP, to flush its transcript, before they all get SIGKILL. */
export const SHUTDOWN_GRACE_MS = 2_000;
const DEFAULT_COLS = 80;
const DEFAULT_ROWS = 24;

/** The part of a pty this host uses: what node-pty gives, and what tests fake. */
export interface Pty {
  readonly pid: number;
  onData(listener: (data: string) => void): void;
  onExit(listener: (exit: { exitCode: number; signal?: number }) => void): void;
  write(data: string): void;
  resize(cols: number, rows: number): void;
  /** Signals the process and its group: SIGHUP unless another signal is named. */
  kill(signal?: string): void;
}

export type SpawnPty = (spec: TerminalSpec, size: { cols: number; rows: number }) => Pty;

interface Attached {
  client: TerminalClient;
  size?: { cols: number; rows: number };
}

/**
 * @entity terminal
 * @holds The server's live state of one session's pseudo-terminal: the session key, the process, its size, the scrollback ring (about 1 MB, oldest bytes dropped first), the attached clients and which was active last, and the time of the last input or output. Never stored: gone when the process exits or the server stops.
 * @invariant At most one terminal per session key.
 * @invariant The scrollback never exceeds its bound.
 * @invariant It runs exactly the spawn spec it was given, never a shell.
 */
interface Terminal {
  key: string;
  pty: Pty;
  size: { cols: number; rows: number };
  scrollback: string[];
  scrollbackLength: number;
  clients: Set<Attached>;
  active?: Attached;
  lastIoAt: number;
  cancelIdle?: () => void;
}

export interface TerminalHostDeps {
  spawn: SpawnPty;
  clock: Clock;
  scrollbackLimit?: number;
  idleMs?: number;
}

export function createTerminalHost({ spawn, clock, scrollbackLimit = SCROLLBACK_LIMIT, idleMs = TERMINAL_IDLE_MS }: TerminalHostDeps): TerminalHost {
  const terminals = new Map<string, Terminal>();
  /** Told after every exit: what `killAll` waits with. */
  const afterExit = new Set<() => void>();
  const now = () => clock.now().getTime();

  const remember = (terminal: Terminal, data: string) => {
    let cut = data.length > scrollbackLimit;
    const chunk = cut ? data.slice(data.length - scrollbackLimit) : data;
    terminal.scrollback.push(chunk);
    terminal.scrollbackLength += chunk.length;
    while (terminal.scrollbackLength > scrollbackLimit) {
      cut = true;
      const first = terminal.scrollback[0] ?? '';
      const over = terminal.scrollbackLength - scrollbackLimit;
      if (first.length <= over) {
        terminal.scrollback.shift();
        terminal.scrollbackLength -= first.length;
      } else {
        terminal.scrollback[0] = first.slice(over);
        terminal.scrollbackLength -= over;
      }
    }
    if (cut) alignHead(terminal);
  };

  /** Moves the start of a cut scrollback to a clean point, so a replay doesn't begin inside an escape sequence or a surrogate pair. */
  const alignHead = (terminal: Terminal) => {
    const first = terminal.scrollback[0];
    if (first === undefined) return;
    const aligned = cleanStart(first);
    if (aligned.length === first.length) return;
    terminal.scrollbackLength -= first.length - aligned.length;
    if (aligned) terminal.scrollback[0] = aligned;
    else terminal.scrollback.shift();
  };

  const fanOut = (terminal: Terminal, send: (client: TerminalClient) => void) => {
    for (const { client } of terminal.clients) {
      try {
        send(client);
      } catch {
        // A client that can't take a frame any more is about to detach.
      }
    }
  };

  /** With nobody attached, a terminal that stays quiet long enough is killed. */
  const idleLater = (terminal: Terminal, wait = idleMs) => {
    terminal.cancelIdle?.();
    terminal.cancelIdle = clock.after(wait, () => {
      terminal.cancelIdle = undefined;
      if (terminals.get(terminal.key) !== terminal || terminal.clients.size > 0) return;
      const quiet = now() - terminal.lastIoAt;
      if (quiet >= idleMs) end(terminal);
      else idleLater(terminal, idleMs - quiet);
    });
  };

  /** Hangs up, and kills it outright if it is still there after a grace period. */
  const end = (terminal: Terminal) => {
    terminal.pty.kill();
    clock.after(KILL_GRACE_MS, () => {
      if (terminals.get(terminal.key) === terminal) terminal.pty.kill('SIGKILL');
    });
  };

  const activate = (terminal: Terminal, attached: Attached) => {
    terminal.active = attached;
    const size = attached.size;
    if (!size || (size.cols === terminal.size.cols && size.rows === terminal.size.rows)) return;
    terminal.size = size;
    terminal.pty.resize(size.cols, size.rows);
  };

  return {
    ensure(key, spec, exited) {
      if (terminals.has(key)) return false;
      const size = { cols: DEFAULT_COLS, rows: DEFAULT_ROWS };
      const pty = spawn(spec, size);
      const terminal: Terminal = { key, pty, size, scrollback: [], scrollbackLength: 0, clients: new Set(), lastIoAt: now() };
      terminals.set(key, terminal);
      pty.onData((data) => {
        terminal.lastIoAt = now();
        remember(terminal, data);
        fanOut(terminal, (client) => client.send({ type: 'output', data }));
      });
      pty.onExit(({ exitCode, signal }) => {
        if (terminals.get(key) !== terminal) return;
        terminals.delete(key);
        terminal.cancelIdle?.();
        fanOut(terminal, (client) => client.send({ type: 'exit', code: exitCode }));
        terminal.clients.clear();
        exited(signal ? { code: exitCode, signal } : { code: exitCode });
        for (const listener of [...afterExit]) listener();
      });
      idleLater(terminal);
      return true;
    },

    attach(key, client): TerminalAttachment {
      const terminal = terminals.get(key);
      if (!terminal) throw new Error(`No terminal runs for ${key}.`);
      const attached: Attached = { client };
      client.send({ type: 'output', data: terminal.scrollback.join(''), replay: true });
      client.send({ type: 'ready' });
      terminal.clients.add(attached);
      terminal.cancelIdle?.();
      terminal.cancelIdle = undefined;
      terminal.active = attached;
      const live = () => terminals.get(key) === terminal && terminal.clients.has(attached);
      return {
        input(data) {
          if (!live()) return;
          terminal.lastIoAt = now();
          activate(terminal, attached);
          terminal.pty.write(data);
        },
        resize(cols, rows) {
          if (!live()) return;
          attached.size = { cols, rows };
          activate(terminal, attached);
        },
        detach() {
          if (!terminal.clients.delete(attached)) return;
          if (terminal.active === attached) terminal.active = undefined;
          if (terminal.clients.size === 0 && terminals.get(key) === terminal) idleLater(terminal);
        },
      };
    },

    kill(key) {
      const terminal = terminals.get(key);
      if (terminal) end(terminal);
    },

    running: (key) => terminals.has(key),

    pid: (key) => terminals.get(key)?.pty.pid,

    killAll(graceMs = SHUTDOWN_GRACE_MS) {
      const all = [...terminals.values()];
      if (all.length === 0) return Promise.resolve();
      const alive = () => all.filter((terminal) => terminals.get(terminal.key) === terminal);
      return new Promise<void>((resolve) => {
        let cancel: (() => void) | undefined;
        /** Kills what is left of every group: what Claude Code left behind (`nohup`, detached) goes with drums. */
        const done = () => {
          afterExit.delete(check);
          cancel?.();
          for (const terminal of all) terminal.pty.kill('SIGKILL');
          resolve();
        };
        function check() {
          if (alive().length === 0) done();
        }
        afterExit.add(check);
        // A hang-up first, so Claude Code can write its last transcript lines; what is still there after the grace gets SIGKILL.
        for (const terminal of all) terminal.pty.kill();
        cancel = clock.after(graceMs, () => {
          cancel = undefined;
          done();
        });
        check();
      });
    },
  };
}

/**
 * Where replaying a cut piece of output may safely begin: just past its first line break, or else at its next escape sequence,
 * and never on the low half of a surrogate pair.
 */
export function cleanStart(text: string): string {
  const newline = text.indexOf('\n');
  if (newline >= 0) return text.slice(newline + 1);
  const escape = text.indexOf('\x1b');
  if (escape >= 0) return text.slice(escape);
  const code = text.charCodeAt(0);
  return code >= 0xdc00 && code <= 0xdfff ? text.slice(1) : text;
}
