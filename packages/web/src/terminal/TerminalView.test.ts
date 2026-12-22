import type { OneOffSession } from '@drums/protocol';
import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeSocket } from './fake-socket.test-support';
import TerminalView from './TerminalView.vue';

/** xterm.js needs a real layout; the test only checks what the view asks of it. */
const terms = vi.hoisted(() => [] as { writes: string[]; resets: number; disposed: boolean; data?: (data: string) => void; modes: { applicationCursorKeysMode: boolean } }[]);
vi.mock('@xterm/xterm', () => ({
  Terminal: class {
    cols = 120;
    rows = 40;
    options: Record<string, unknown> = {};
    modes = { applicationCursorKeysMode: false };
    record = { writes: [] as string[], resets: 0, disposed: false, data: undefined as ((data: string) => void) | undefined, modes: this.modes };
    constructor() {
      terms.push(this.record);
    }
    loadAddon() {}
    open() {}
    focus() {}
    reset() {
      this.record.resets++;
      this.record.writes = [];
    }
    clear() {}
    write(data: string) {
      this.record.writes.push(data);
    }
    onData(listener: (data: string) => void) {
      this.record.data = listener;
      return { dispose: () => (this.record.data = undefined) };
    }
    dispose() {
      this.record.disposed = true;
    }
  },
}));
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class { fit() {} } }));

const at = '2026-01-01T10:00:00.000Z';
const session = (rest: Partial<OneOffSession> = {}): OneOffSession => ({
  id: 's1',
  folder: '/code/drums',
  claudeSessionId: 'c1',
  title: 'Fix the build',
  status: 'running',
  open: true,
  cost: { costUsd: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, turns: 0 },
  createdAt: at,
  lastActiveAt: at,
  ...rest,
});

const view = async (s = session()) => {
  const wrapper = mount(TerminalView, { props: { session: s, socket: (url: string) => new FakeSocket(url) } });
  const socket = FakeSocket.all.at(-1)!;
  socket.open();
  socket.frame({ type: 'output', data: 'screen', replay: true });
  socket.frame({ type: 'ready' });
  await flushPromises();
  return { wrapper, socket, term: terms.at(-1)! };
};

beforeEach(() => {
  FakeSocket.all = [];
  terms.length = 0;
});

describe('a terminal view', () => {
  it('writes the replay on a cleared screen, reports its size and sends what is typed', async () => {
    const { socket, term } = await view();
    expect(term.resets).toBe(1);
    expect(term.writes).toEqual(['screen']);
    expect(socket.sent).toContainEqual({ type: 'resize', cols: 120, rows: 40 });
    term.data?.('y');
    expect(socket.sent.at(-1)).toEqual({ type: 'input', data: 'y' });
  });

  it('sends the key bar keys', async () => {
    const { wrapper, socket, term } = await view();
    await wrapper.get('[data-key="Ctrl-C"]').trigger('click');
    await wrapper.get('[data-key="Esc"]').trigger('click');
    term.modes.applicationCursorKeysMode = true;
    await wrapper.get('[data-key="↑"]').trigger('click');
    expect(socket.sent.slice(-3)).toEqual([
      { type: 'input', data: '\x03' },
      { type: 'input', data: '\x1b' },
      { type: 'input', data: '\x1bOA' },
    ]);
  });

  it('offers Restart after the process exits', async () => {
    const { wrapper, socket } = await view();
    expect(wrapper.find('.exit').exists()).toBe(false);
    socket.frame({ type: 'exit', code: 0 });
    await flushPromises();
    expect(wrapper.get('.exit').text()).toContain('exited (code 0)');
    expect(wrapper.find('.fresh').exists()).toBe(false);
    await wrapper.get('.restart').trigger('click');
    expect(socket.sent.at(-1)).toEqual({ type: 'restart' });
    socket.frame({ type: 'output', data: '', replay: true });
    await flushPromises();
    expect(wrapper.find('.exit').exists()).toBe(false);
  });

  it('shows why a failed session failed and offers Start fresh', async () => {
    const { wrapper, socket } = await view(session({ status: 'error', error: 'The conversation could not be resumed.' }));
    socket.frame({ type: 'exit' });
    await flushPromises();
    expect(wrapper.get('.exit').text()).toContain('The conversation could not be resumed.');
    await wrapper.get('.fresh').trigger('click');
    expect(socket.sent.at(-1)).toEqual({ type: 'restart', fresh: true });
  });

  it('shows why the server refused the session instead of reconnecting forever', async () => {
    const wrapper = mount(TerminalView, {
      props: { session: session(), socket: (url: string) => new FakeSocket(url), probe: () => Promise.resolve({ status: 404 }) },
    });
    FakeSocket.all.at(-1)!.drop();
    await flushPromises();
    expect(wrapper.get('.refused').text()).toBe('This session no longer exists on the server.');
    expect(wrapper.text()).not.toContain('Reconnecting');
    expect(FakeSocket.all).toHaveLength(1);
  });

  it('disposes the terminal and closes the socket when the tab goes', async () => {
    const { wrapper, socket, term } = await view();
    wrapper.unmount();
    expect(term.disposed).toBe(true);
    expect(socket.closed).toBe(true);
  });
});
