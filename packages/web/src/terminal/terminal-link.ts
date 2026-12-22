import { TerminalServerFrame, terminalPath, type TerminalClientFrame } from '@drums/protocol';

/**
 * @mechanic terminal-view
 * @responsibility Show one session's terminal in the browser and connect it to the server: one web component all session tabs use.
 * @hides xterm.js with its fit addon and its WebGL renderer (solid box-drawing lines; the DOM renderer where WebGL is missing, fails or loses its context), the WebSocket to the server and its frames, reconnecting with backoff (giving up with the reason once the server says the session is gone or the host is refused, which it asks over HTTP because a browser hides why an upgrade failed) and clearing the screen before the replay, reporting the size when the element resizes or the tab becomes active, focus, and the touch key bar (Esc, Tab, arrows, Ctrl-C, Enter) shown only on coarse-pointer devices.
 * @interface Component: a session id in; a live terminal out, plus `connected`, `exited` (with code) and a `restart` request when the process has exited, for the tab to show.
 * @dependsOn terminal-frame, one-off-session
 * @rejected Putting xterm.js and the socket straight into SessionView: the reconnect, resize and key-bar logic would sit next to tab chrome and could not be reused or tested alone. Also rejected: a hosted terminal web app such as ttyd or gotty in an iframe, which brings its own server, its own auth and no drums styling.
 * @invariant No other code opens a session's socket or creates an xterm (rule r10).
 * @invariant After an `exit` frame it never reconnects on its own: an attach would start the process again, and only the user's Restart may do that.
 */

/** What the link writes to: the terminal emulator, or a fake in tests. */
export interface TerminalScreen {
  /** Clear everything, scrollback too, and write the replay. */
  reset(data: string): void;
  write(data: string): void;
  /** The size in cells to report. */
  size(): { cols: number; rows: number };
}

/** The part of the browser's `WebSocket` the link uses. */
export interface SocketLike {
  readonly readyState: number;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: unknown) => void) | null;
  onerror: ((event: unknown) => void) | null;
  send(data: string): void;
  close(): void;
}

export type TerminalExit = { code?: number; error?: string };
/**
 * `connecting` until the replay is done, `live` after it, `offline` while waiting to reconnect, `exited` once the process ended,
 * `refused` when the server turned the connection down for good (the session is gone, or this host isn't allowed).
 */
export type LinkState = { phase: 'connecting' | 'live' | 'offline' } | { phase: 'exited'; exit: TerminalExit } | { phase: 'refused'; reason: string };

/** What the server says about the session over plain HTTP: the status, and its error text if it sent one. */
export type Probe = (session: string) => Promise<{ status: number; error?: string }>;

export interface TerminalLinkOptions {
  session: string;
  screen: TerminalScreen;
  onState: (state: LinkState) => void;
  /** The browser's `WebSocket` by default. */
  socket?: (url: string) => SocketLike;
  /** The page's location by default: the socket is same-origin. */
  location?: { protocol: string; host: string };
  /** Backoff before reconnect number `attempt` (from 0): 0.5 s doubling, at most 10 s. */
  backoff?: (attempt: number) => number;
  /**
   * Asked after a socket closes without ever opening, since a browser hides why an upgrade failed.
   * By default a GET of the session: a 404 or 403 there means a retry can't succeed.
   */
  probe?: Probe;
}

const OPEN = 1;
const defaultBackoff = (attempt: number) => Math.min(500 * 2 ** attempt, 10_000);
const defaultProbe: Probe = async (session) => {
  const response = await fetch(sessionPath(session));
  const body: unknown = await response.json().catch(() => undefined);
  const error = body && typeof body === 'object' && 'error' in body && typeof body.error === 'string' ? body.error : undefined;
  return { status: response.status, ...(error ? { error } : {}) };
};
const sessionPath = (session: string) => `/api/sessions/${encodeURIComponent(session)}`;

/** Why the server refused the session for good, or nothing when a retry may still work. */
export function refusal({ status, error }: { status: number; error?: string }): string | undefined {
  if (status === 404) return 'This session no longer exists on the server.';
  if (status === 403) return `The server refused this connection: ${error ?? 'this host or origin is not allowed'}`;
  return undefined;
}

export const terminalUrl = (session: string, location: { protocol: string; host: string }) =>
  `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${terminalPath(session)}`;

/** The socket half of `terminal-view`: one session's frames in and out, with reconnects. */
export function openTerminalLink(options: TerminalLinkOptions) {
  const { session, screen, onState } = options;
  const makeSocket = options.socket ?? ((url: string) => new WebSocket(url) as unknown as SocketLike);
  const backoff = options.backoff ?? defaultBackoff;
  const probe = options.probe ?? defaultProbe;
  const url = terminalUrl(session, options.location ?? window.location);

  let socket: SocketLike | undefined;
  let state: LinkState = { phase: 'connecting' };
  let attempt = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  /** Sent once the next socket opens: a restart asked for while none was open. */
  let pending: TerminalClientFrame | undefined;

  const set = (next: LinkState) => {
    state = next;
    onState(next);
  };
  const send = (frame: TerminalClientFrame) => {
    if (socket?.readyState === OPEN) socket.send(JSON.stringify(frame));
  };
  const resize = () => {
    if (state.phase !== 'live') return;
    const { cols, rows } = screen.size();
    if (cols > 0 && rows > 0) send({ type: 'resize', cols, rows });
  };

  const onFrame = (raw: unknown) => {
    if (typeof raw !== 'string') return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return;
    }
    const frame = TerminalServerFrame.safeParse(parsed);
    if (!frame.success) return;
    const f = frame.data;
    if (f.type === 'output') {
      if (f.replay) {
        // A new attach: connecting, or a restart. Whatever exited before runs again.
        screen.reset(f.data);
        if (state.phase === 'exited') set({ phase: 'connecting' });
      } else screen.write(f.data);
    } else if (f.type === 'ready') {
      attempt = 0;
      set({ phase: 'live' });
      resize();
    } else {
      set({ phase: 'exited', exit: { ...(f.code !== undefined ? { code: f.code } : {}), ...(f.error ? { error: f.error } : {}) } });
    }
  };

  const connect = () => {
    if (disposed) return;
    retry = undefined;
    const current = makeSocket(url);
    socket = current;
    if (state.phase !== 'exited') set({ phase: 'connecting' });
    let opened = false;
    current.onopen = () => {
      opened = true;
      if (pending) send(pending);
      pending = undefined;
    };
    current.onmessage = (event) => onFrame(event.data);
    current.onerror = () => undefined;
    current.onclose = () => {
      if (socket !== current || disposed) return;
      socket = undefined;
      // The process ended: reconnecting would start it again, which is the user's call.
      if (state.phase === 'exited') return;
      set({ phase: 'offline' });
      const wait = backoff(attempt++);
      if (opened) {
        retry = setTimeout(connect, wait);
        return;
      }
      // Never opened: maybe refused. Ask why, and give up only when a retry can't help.
      void probe(session)
        .then(refusal, () => undefined)
        .then((reason) => {
          if (disposed || socket) return;
          if (reason) set({ phase: 'refused', reason });
          else retry = setTimeout(connect, wait);
        });
    };
  };

  connect();

  return {
    get state() {
      return state;
    },
    input: (data: string) => {
      if (data) send({ type: 'input', data });
    },
    /** Report the screen's size, if the terminal is live. */
    resize,
    /** Start the process again; `fresh` with a new conversation. */
    restart: (fresh = false) => {
      const frame: TerminalClientFrame = fresh ? { type: 'restart', fresh: true } : { type: 'restart' };
      if (socket?.readyState === OPEN) return send(frame);
      // No socket: attaching again starts it, resuming. A fresh start still has to say so.
      pending = fresh ? frame : undefined;
      if (retry) clearTimeout(retry);
      if (!socket) connect();
    },
    dispose: () => {
      disposed = true;
      if (retry) clearTimeout(retry);
      socket?.close();
      socket = undefined;
    },
  };
}

export type TerminalLink = ReturnType<typeof openTerminalLink>;

/** What the touch key bar sends, as a terminal encodes each key. Arrows depend on the cursor-key mode the program set. */
export const KEYS = ['Esc', 'Tab', '←', '↑', '↓', '→', 'Ctrl-C', 'Enter'] as const;
export type Key = (typeof KEYS)[number];
export function keySequence(key: Key, applicationCursor = false): string {
  const arrow = (letter: string) => `\x1b${applicationCursor ? 'O' : '['}${letter}`;
  switch (key) {
    case 'Esc':
      return '\x1b';
    case 'Tab':
      return '\t';
    case '←':
      return arrow('D');
    case '↑':
      return arrow('A');
    case '↓':
      return arrow('B');
    case '→':
      return arrow('C');
    case 'Ctrl-C':
      return '\x03';
    case 'Enter':
      return '\r';
  }
}
