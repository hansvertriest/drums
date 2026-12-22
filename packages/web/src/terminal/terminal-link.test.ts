import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeSocket } from './fake-socket.test-support';
import { KEYS, keySequence, openTerminalLink, terminalUrl, type LinkState } from './terminal-link';

const screen = () => {
  const calls: string[] = [];
  return {
    calls,
    reset: (data: string) => void calls.push(`reset:${data}`),
    write: (data: string) => void calls.push(`write:${data}`),
    size: () => ({ cols: 100, rows: 30 }),
  };
};

const start = () => {
  const s = screen();
  const states: LinkState[] = [];
  const link = openTerminalLink({
    session: 's1',
    screen: s,
    onState: (state) => states.push(state),
    socket: (url) => new FakeSocket(url),
    location: { protocol: 'http:', host: '127.0.0.1:4180' },
  });
  const socket = FakeSocket.all.at(-1)!;
  socket.open();
  return { link, screen: s, states, socket };
};

beforeEach(() => {
  FakeSocket.all = [];
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

describe('the terminal link', () => {
  it('connects to the session socket on the same origin', () => {
    expect(terminalUrl('s 1', { protocol: 'https:', host: 'drums.local' })).toBe('wss://drums.local/api/sessions/s%201/terminal');
    const { socket } = start();
    expect(socket.url).toBe('ws://127.0.0.1:4180/api/sessions/s1/terminal');
  });

  it('clears the screen and writes the replay, even an empty one, then writes live output', () => {
    const { socket, screen: s } = start();
    socket.frame({ type: 'output', data: '', replay: true });
    socket.frame({ type: 'output', data: 'hi' });
    socket.frame({ type: 'output', data: 'again', replay: true });
    expect(s.calls).toEqual(['reset:', 'write:hi', 'reset:again']);
  });

  it('reports its size right after ready, not before, and on every resize after', () => {
    const { socket, link } = start();
    link.resize();
    expect(socket.sent).toEqual([]);
    socket.frame({ type: 'output', data: 'x', replay: true });
    socket.frame({ type: 'ready' });
    expect(socket.sent).toEqual([{ type: 'resize', cols: 100, rows: 30 }]);
    link.resize();
    expect(socket.sent).toHaveLength(2);
  });

  it('sends typed input', () => {
    const { socket, link } = start();
    link.input('ls\r');
    link.input('');
    expect(socket.sent).toEqual([{ type: 'input', data: 'ls\r' }]);
  });

  it('reconnects with backoff when the socket drops', () => {
    const { socket, states } = start();
    socket.drop();
    expect(states.at(-1)).toEqual({ phase: 'offline' });
    vi.advanceTimersByTime(499);
    expect(FakeSocket.all).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(FakeSocket.all).toHaveLength(2);
    FakeSocket.all[1]!.drop();
    vi.advanceTimersByTime(999);
    expect(FakeSocket.all).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(FakeSocket.all).toHaveLength(3);
  });

  it('does not reconnect after an exit frame', () => {
    const { socket, states } = start();
    socket.frame({ type: 'exit', code: 0 });
    expect(states.at(-1)).toEqual({ phase: 'exited', exit: { code: 0 } });
    socket.drop();
    vi.advanceTimersByTime(60_000);
    expect(FakeSocket.all).toHaveLength(1);
    expect(states.at(-1)).toEqual({ phase: 'exited', exit: { code: 0 } });
  });

  it('restarts on the open socket, fresh when asked, and the next replay brings it back', () => {
    const { socket, link, states } = start();
    socket.frame({ type: 'exit', error: 'Resume failed.' });
    link.restart();
    link.restart(true);
    expect(socket.sent).toEqual([{ type: 'restart' }, { type: 'restart', fresh: true }]);
    socket.frame({ type: 'output', data: '', replay: true });
    expect(states.at(-1)).toEqual({ phase: 'connecting' });
  });

  it('restarts with a new socket when the old one closed after the exit', () => {
    const { socket, link } = start();
    socket.frame({ type: 'exit', code: 1 });
    socket.drop();
    link.restart(true);
    const next = FakeSocket.all[1]!;
    next.open();
    expect(next.sent).toEqual([{ type: 'restart', fresh: true }]);
  });

  it('closes the socket and stops reconnecting once disposed', () => {
    const { socket, link } = start();
    link.dispose();
    expect(socket.closed).toBe(true);
    socket.drop();
    vi.advanceTimersByTime(60_000);
    expect(FakeSocket.all).toHaveLength(1);
  });

  it('ignores frames that are not the protocol', () => {
    const { socket, screen: s } = start();
    socket.onmessage?.({ data: 'nonsense' });
    socket.frame({ type: 'output' });
    expect(s.calls).toEqual([]);
  });
});

describe('the key bar', () => {
  it('sends each key as a terminal encodes it', () => {
    expect(KEYS.map((key) => keySequence(key))).toEqual(['\x1b', '\t', '\x1b[D', '\x1b[A', '\x1b[B', '\x1b[C', '\x03', '\r']);
  });

  it('sends arrows in application cursor mode when the program asked for it', () => {
    expect(keySequence('↑', true)).toBe('\x1bOA');
  });
});
