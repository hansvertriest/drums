import type { Terminal } from '@xterm/xterm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useWebglRenderer, webglAvailable } from './terminal-webgl';

/** A terminal that only records the addons loaded into it. */
const terminal = () => {
  const loaded: unknown[] = [];
  return { loaded, term: { loadAddon: (addon: unknown) => void loaded.push(addon) } as unknown as Terminal };
};

/** A WebGL addon double: `lose()` plays a lost context. */
class FakeAddon {
  static last?: FakeAddon;
  disposed = 0;
  private lost?: () => void;
  constructor() {
    FakeAddon.last = this;
  }
  onContextLoss(listener: () => void) {
    this.lost = listener;
    return { dispose: () => undefined };
  }
  dispose() {
    this.disposed++;
  }
  lose() {
    this.lost?.();
  }
}
const load = () => Promise.resolve({ WebglAddon: FakeAddon } as unknown as typeof import('@xterm/addon-webgl'));

const withWebgl = () => {
  vi.stubGlobal('WebGL2RenderingContext', class {});
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({} as RenderingContext);
};
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the WebGL renderer', () => {
  it('stays on the DOM renderer where there is no WebGL', async () => {
    const { term, loaded } = terminal();
    expect(webglAvailable()).toBe(false);
    await useWebglRenderer(term, () => true, load);
    expect(loaded).toEqual([]);
  });

  it('loads where there is, and goes back to the DOM renderer when the context is lost', async () => {
    withWebgl();
    const { term, loaded } = terminal();
    const dispose = await useWebglRenderer(term, () => true, load);
    expect(loaded).toEqual([FakeAddon.last]);
    FakeAddon.last!.lose();
    expect(FakeAddon.last!.disposed).toBe(1);
    dispose();
    expect(FakeAddon.last!.disposed).toBe(1);
  });

  it('stays on the DOM renderer when the addon fails to load, or the view went meanwhile', async () => {
    withWebgl();
    const { term, loaded } = terminal();
    await useWebglRenderer(term, () => true, () => Promise.reject(new Error('chunk failed')));
    await useWebglRenderer(term, () => false, load);
    expect(loaded).toEqual([]);
  });

  it('stays on the DOM renderer when loading the addon throws', async () => {
    withWebgl();
    const term = { loadAddon: () => { throw new Error('no context'); } } as unknown as Terminal;
    const dispose = await useWebglRenderer(term, () => true, load);
    expect(() => dispose()).not.toThrow();
  });
});
