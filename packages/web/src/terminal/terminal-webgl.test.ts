import type { Terminal } from '@xterm/xterm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { backingTooSmall, useWebglRenderer, webglAvailable } from './terminal-webgl';

/** A screen holding a canvas laid out `css` CSS pixels wide with a backing store `backing` pixels wide. */
const screenWith = (backing: number, css: number) => {
  const screen = document.createElement('div');
  screen.className = 'xterm-screen';
  const canvas = document.createElement('canvas');
  canvas.width = backing;
  Object.defineProperty(canvas, 'clientWidth', { value: css });
  screen.append(canvas);
  return { screen, canvas };
};

/** A terminal that only records the addons loaded into it. */
const terminal = (screen?: HTMLElement) => {
  const loaded: unknown[] = [];
  const element = document.createElement('div');
  if (screen) element.append(screen);
  return { loaded, term: { element, loadAddon: (addon: unknown) => void loaded.push(addon) } as unknown as Terminal };
};
/** Lets the mutation observers run. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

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
const load = () => Promise.resolve({ WebglAddon: FakeAddon } as unknown as Pick<typeof import('@xterm/addon-webgl'), 'WebglAddon'>);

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

  it('falls back to the DOM renderer, once and quietly, when the canvas draws below the screen resolution', async () => {
    withWebgl();
    vi.stubGlobal('devicePixelRatio', 3);
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const { screen, canvas } = screenWith(1059, 353);
    const { term } = terminal(screen);
    const dispose = await useWebglRenderer(term, () => true, load);
    expect(FakeAddon.last!.disposed).toBe(0);
    // The canvas shrinks to its CSS size once the pixel-ratio observer reports, with no render after it.
    canvas.width = 353;
    await settle();
    expect(FakeAddon.last!.disposed).toBe(1);
    expect(info).toHaveBeenCalledTimes(1);
    // Once gone, it no longer watches.
    canvas.width = 300;
    await settle();
    expect(info).toHaveBeenCalledTimes(1);
    dispose();
    expect(FakeAddon.last!.disposed).toBe(1);
  });

  it('falls back straight away when the canvas is too small once loaded, and keeps WebGL while it is right', async () => {
    withWebgl();
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
    vi.stubGlobal('devicePixelRatio', 2);
    const small = terminal(screenWith(400, 400).screen);
    await useWebglRenderer(small.term, () => true, load);
    expect(FakeAddon.last!.disposed).toBe(1);

    const fine = screenWith(800, 400);
    const right = terminal(fine.screen);
    await useWebglRenderer(right.term, () => true, load);
    fine.canvas.width = 801;
    await settle();
    expect(FakeAddon.last!.disposed).toBe(0);
  });
});

describe('backingTooSmall', () => {
  it('compares the backing width with the CSS width × the pixel ratio, with some slack', () => {
    expect(backingTooSmall(screenWith(353, 353).screen, 3)).toBe(true);
    expect(backingTooSmall(screenWith(1059, 353).screen, 3)).toBe(false);
    expect(backingTooSmall(screenWith(1000, 353).screen, 3)).toBe(false);
    expect(backingTooSmall(screenWith(800, 800).screen, 1)).toBe(false);
  });

  it('looks at every canvas: the link layer can be right while the drawing canvas is not', () => {
    const { screen } = screenWith(1059, 353);
    screen.append(screenWith(353, 353).canvas);
    expect(backingTooSmall(screen, 3)).toBe(true);
  });

  it('says nothing while there is no canvas or it is not laid out', () => {
    expect(backingTooSmall(null, 2)).toBe(false);
    expect(backingTooSmall(document.createElement('div'), 2)).toBe(false);
    expect(backingTooSmall(screenWith(0, 0).screen, 2)).toBe(false);
  });
});
