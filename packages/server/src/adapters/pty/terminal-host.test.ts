import type { Clock, TerminalExit, TerminalSpec } from '@drums/core';
import type { TerminalServerFrame } from '@drums/protocol';
import { describe, expect, it } from 'vitest';
import { createSystemClock } from '../system/clock.js';
import { loadNodePty } from './node-pty.js';
import { createTerminalHost, TERMINAL_IDLE_MS, type Pty } from './terminal-host.js';

let nextPid = 4000;

class FakePty implements Pty {
  readonly pid = nextPid++;
  written: string[] = [];
  sizes: Array<[number, number]> = [];
  kills: Array<string | undefined> = [];
  private data?: (data: string) => void;
  private exit?: (exit: { exitCode: number; signal?: number }) => void;
  constructor(
    readonly spec: TerminalSpec,
    public size: { cols: number; rows: number },
  ) {}
  onData(listener: (data: string) => void) {
    this.data = listener;
  }
  onExit(listener: (exit: { exitCode: number; signal?: number }) => void) {
    this.exit = listener;
  }
  write(data: string) {
    this.written.push(data);
  }
  resize(cols: number, rows: number) {
    this.sizes.push([cols, rows]);
  }
  kill(signal?: string) {
    this.kills.push(signal);
  }
  emit(data: string) {
    this.data?.(data);
  }
  end(exitCode = 0) {
    this.exit?.({ exitCode });
  }
}

function setup(options: { scrollbackLimit?: number } = {}) {
  let at = 0;
  const timers: Array<{ due: number; fn: () => void; cancelled: boolean }> = [];
  const clock: Clock = {
    now: () => new Date(at),
    after(ms, fn) {
      const timer = { due: at + ms, fn, cancelled: false };
      timers.push(timer);
      return () => void (timer.cancelled = true);
    },
  };
  /** Lets `ms` pass, running what falls due on the way. */
  const pass = (ms: number) => {
    const until = at + ms;
    for (;;) {
      const next = timers.filter((t) => !t.cancelled && t.due <= until).sort((a, b) => a.due - b.due)[0];
      if (!next) break;
      next.cancelled = true;
      at = next.due;
      next.fn();
    }
    at = until;
  };
  const ptys: FakePty[] = [];
  const host = createTerminalHost({
    clock,
    spawn: (spec, size) => {
      const pty = new FakePty(spec, size);
      ptys.push(pty);
      return pty;
    },
    ...options,
  });
  const exits: TerminalExit[] = [];
  const spec: TerminalSpec = { file: '/bin/claude', args: ['--session-id', 'u1'], cwd: '/code/app', env: { TERM: 'xterm-256color' } };
  return { host, ptys, exits, spec, pass, start: (key = 's1') => host.ensure(key, spec, (exit) => exits.push(exit)) };
}

const client = () => {
  const frames: TerminalServerFrame[] = [];
  return { frames, send: (frame: TerminalServerFrame) => void frames.push(frame) };
};

describe('terminal host', () => {
  it('starts one process per key with exactly the spec it was given', () => {
    const { host, ptys, spec, start } = setup();
    expect(start()).toBe(true);
    expect(start()).toBe(false);
    expect(ptys).toHaveLength(1);
    expect(ptys[0]?.spec).toEqual(spec);
    expect(host.running('s1')).toBe(true);
    expect(() => host.attach('other', client())).toThrow(/No terminal/);
  });

  it('replays the scrollback to a new client, then streams output to every client', () => {
    const { host, ptys, start } = setup();
    start();
    ptys[0]?.emit('hello ');
    ptys[0]?.emit('world');
    const a = client();
    host.attach('s1', a);
    expect(a.frames).toEqual([{ type: 'output', data: 'hello world', replay: true }, { type: 'ready' }]);
    const b = client();
    host.attach('s1', b);
    ptys[0]?.emit('!');
    expect(a.frames.at(-1)).toEqual({ type: 'output', data: '!' });
    expect(b.frames.at(-1)).toEqual({ type: 'output', data: '!' });
  });

  it('keeps the scrollback within its bound, dropping the oldest output first', () => {
    const { host, ptys, start } = setup({ scrollbackLimit: 10 });
    start();
    ptys[0]?.emit('abcdef');
    ptys[0]?.emit('ghijkl');
    ptys[0]?.emit('0123456789XYZ');
    const a = client();
    host.attach('s1', a);
    expect(a.frames[0]).toEqual({ type: 'output', data: '3456789XYZ', replay: true });
  });

  it('starts a cut scrollback past the next line break, so no escape sequence straddles the cut', () => {
    const { host, ptys, start } = setup({ scrollbackLimit: 30 });
    start();
    ptys[0]?.emit('\x1b]8;;https://example.com\x1b\\link\x1b]8;;\x1b\\\r\nnext line');
    const a = client();
    host.attach('s1', a);
    expect(a.frames[0]).toEqual({ type: 'output', data: 'next line', replay: true });
  });

  it('without a line break, starts a cut scrollback at the next escape sequence', () => {
    const { host, ptys, start } = setup({ scrollbackLimit: 12 });
    start();
    ptys[0]?.emit('abc\x1b[31mred\x1b[0mok');
    const a = client();
    host.attach('s1', a);
    expect(a.frames[0]).toEqual({ type: 'output', data: '\x1b[0mok', replay: true });
  });

  it('aligns the chunk that becomes the head once a whole chunk is dropped', () => {
    const { host, ptys, start } = setup({ scrollbackLimit: 12 });
    start();
    ptys[0]?.emit('first!');
    ptys[0]?.emit('1;31mx\ny');
    ptys[0]?.emit('tail!');
    const a = client();
    host.attach('s1', a);
    expect(a.frames[0]).toEqual({ type: 'output', data: 'ytail!', replay: true });
  });

  it('never starts a cut scrollback on the low half of a surrogate pair', () => {
    const { host, ptys, start } = setup({ scrollbackLimit: 3 });
    start();
    ptys[0]?.emit('ab🚀cd');
    const a = client();
    host.attach('s1', a);
    expect(a.frames[0]).toEqual({ type: 'output', data: 'cd', replay: true });
  });

  it('sends input to the process and resizes it to the client that was active last', () => {
    const { host, ptys, start } = setup();
    start();
    const pty = ptys[0];
    const desk = host.attach('s1', client());
    desk.resize(120, 40);
    const phone = host.attach('s1', client());
    phone.resize(50, 30);
    expect(pty?.sizes).toEqual([
      [120, 40],
      [50, 30],
    ]);
    desk.input('ls\r');
    expect(pty?.written).toEqual(['ls\r']);
    expect(pty?.sizes.at(-1)).toEqual([120, 40]);
    // The same size again changes nothing.
    desk.input('x');
    expect(pty?.sizes).toHaveLength(3);
    desk.detach();
    desk.input('ignored');
    expect(pty?.written).toEqual(['ls\r', 'x']);
  });

  it('tells the owner and every client when the process exits, and can start again', () => {
    const { host, ptys, exits, start } = setup();
    start();
    const a = client();
    host.attach('s1', a);
    ptys[0]?.end(1);
    expect(exits).toEqual([{ code: 1 }]);
    expect(a.frames.at(-1)).toEqual({ type: 'exit', code: 1 });
    expect(host.running('s1')).toBe(false);
    expect(start()).toBe(true);
    expect(ptys).toHaveLength(2);
  });

  it('kills a process with no client after 15 quiet minutes, and not while a client is attached', () => {
    const { host, ptys, pass, start } = setup();
    start();
    const pty = ptys[0];
    const a = host.attach('s1', client());
    pass(TERMINAL_IDLE_MS * 2);
    expect(pty?.kills).toEqual([]);
    a.detach();
    pass(TERMINAL_IDLE_MS - 1000);
    // Output keeps it alive.
    pty?.emit('tick');
    pass(2000);
    expect(pty?.kills).toEqual([]);
    pass(TERMINAL_IDLE_MS);
    expect(pty?.kills).toEqual([undefined]);
  });

  it('hangs up on kill, and kills outright when the process does not go', () => {
    const { host, ptys, pass, start } = setup();
    start();
    host.kill('s1');
    expect(ptys[0]?.kills).toEqual([undefined]);
    pass(10_000);
    expect(ptys[0]?.kills).toEqual([undefined, 'SIGKILL']);
  });
});

describe('terminal host at shutdown', () => {
  it('hangs up on every process, waits for them, then kills what is left of each group', async () => {
    const { host, ptys, pass, start } = setup();
    start('s1');
    start('s2');
    let settled = false;
    const all = host.killAll(2_000).then(() => void (settled = true));
    expect(ptys.map((p) => p.kills)).toEqual([[undefined], [undefined]]);
    ptys[0]?.end(0);
    await Promise.resolve();
    expect(settled).toBe(false);
    pass(2_000);
    await all;
    expect(ptys.map((p) => p.kills)).toEqual([
      [undefined, 'SIGKILL'],
      [undefined, 'SIGKILL'],
    ]);
  });

  it('settles at once when every process exits on the hang-up', async () => {
    const { host, ptys, start } = setup();
    start('s1');
    const all = host.killAll(60_000);
    ptys[0]?.end(0);
    await all;
    expect(ptys[0]?.kills).toEqual([undefined, 'SIGKILL']);
    await expect(createTerminalHost({ spawn: () => ptys[0]!, clock: createSystemClock() }).killAll()).resolves.toBeUndefined();
  });
});

describe('terminal host on node-pty', () => {
  it('ends what the process started too, even what ignores the hang-up', async () => {
    const host = createTerminalHost({ clock: createSystemClock(), spawn: await loadNodePty() });
    host.ensure('group', { file: '/bin/sh', args: ['-c', 'nohup sleep 30 >/dev/null 2>&1 & echo "PID=$!"; wait'], cwd: '/', env: { PATH: '/usr/bin:/bin' } }, () => undefined);
    const a = client();
    host.attach('group', a);
    let sleeper: number | undefined;
    for (let i = 0; i < 100 && sleeper === undefined; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      const match = /PID=(\d+)/.exec(a.frames.flatMap((f) => (f.type === 'output' ? [f.data] : [])).join(''));
      if (match) sleeper = Number(match[1]);
    }
    expect(sleeper).toBeDefined();
    await host.killAll(500);
    await new Promise((resolve) => setTimeout(resolve, 100));
    const alive = () => {
      try {
        process.kill(sleeper!, 0);
        return true;
      } catch {
        return false;
      }
    };
    expect(alive()).toBe(false);
  });

  it('without a node-pty build, still loads and fails each spawn with the reason', async () => {
    const spawn = await loadNodePty(() => Promise.reject(new Error('Cannot find module pty.node')));
    expect(() => spawn({ file: '/bin/echo', args: [], cwd: '/', env: {} }, { cols: 80, rows: 24 })).toThrow("terminal support isn't built: Cannot find module pty.node");
  });

  it('runs a real program in a pty, without a shell', async () => {
    const host = createTerminalHost({ clock: createSystemClock(), spawn: await loadNodePty() });
    const exited = new Promise<TerminalExit>((resolve) => {
      host.ensure('real', { file: '/bin/echo', args: ['$HOME', 'a b'], cwd: '/', env: { PATH: '/usr/bin:/bin' } }, resolve);
    });
    const a = client();
    host.attach('real', a);
    expect(await exited).toEqual({ code: 0 });
    const output = a.frames.flatMap((f) => (f.type === 'output' ? [f.data] : [])).join('');
    // No shell expanded the variable or split the argument.
    expect(output).toContain('$HOME a b');
  });
});
