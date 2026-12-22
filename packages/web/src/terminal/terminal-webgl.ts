/** @mechanic terminal-view */
import type { Terminal } from '@xterm/xterm';

/** Whether this browser can give the page a WebGL2 context, which the WebGL renderer needs. */
export function webglAvailable(): boolean {
  try {
    return typeof WebGL2RenderingContext !== 'undefined' && document.createElement('canvas').getContext('webgl2') !== null;
  } catch {
    return false;
  }
}

/** Below this share of its CSS size × `devicePixelRatio`, the WebGL canvas's backing store is too small to show anything. */
const MIN_BACKING_SHARE = 0.9;

/**
 * Whether a canvas the WebGL renderer put in `screen` (its drawing canvas and its link layer) has too small a backing
 * store. xterm sizes them from `devicePixelContentBoxSize`, and a browser that reports that in CSS pixels (Chromium under
 * an emulated device scale factor) leaves the drawing canvas blank. Canvases not laid out yet are skipped.
 */
export function backingTooSmall(screen: Element | null | undefined, dpr = globalThis.devicePixelRatio || 1): boolean {
  return [...(screen?.querySelectorAll('canvas') ?? [])].some((canvas) => canvas.clientWidth > 0 && canvas.width < canvas.clientWidth * dpr * MIN_BACKING_SHARE);
}

/**
 * Draws the terminal with WebGL where it can: the DOM renderer leaves gaps between box-drawing characters, so Claude Code's
 * lines look dashed, while the WebGL renderer draws them as solid glyphs. Falls back to the DOM renderer when WebGL is
 * missing, when the addon fails to load, when the context is lost, and when its canvas turns out too small to draw
 * (checked after loading and whenever a canvas is resized: see `backingTooSmall`). Gives a dispose for the addon; `wanted` says whether
 * the terminal is still shown once the addon has loaded.
 */
export async function useWebglRenderer(term: Terminal, wanted: () => boolean = () => true, load: () => Promise<Pick<typeof import('@xterm/addon-webgl'), 'WebglAddon'>> = () => import('@xterm/addon-webgl')): Promise<() => void> {
  if (!webglAvailable()) return () => undefined;
  try {
    const { WebglAddon } = await load();
    // The view may have gone while the addon loaded.
    if (!wanted()) return () => undefined;
    const addon = new WebglAddon();
    let disposed = false;
    let watch: MutationObserver | undefined;
    const dispose = () => {
      if (disposed) return;
      disposed = true;
      watch?.disconnect();
      addon.dispose();
    };
    // xterm goes back to its DOM renderer once the addon is gone.
    addon.onContextLoss(dispose);
    term.loadAddon(addon);
    const screen = term.element?.querySelector('.xterm-screen');
    const check = () => {
      if (disposed || !backingTooSmall(screen)) return;
      console.info('drums: the WebGL canvas draws below the screen resolution; using the DOM renderer');
      dispose();
    };
    // xterm sets a canvas's backing size and CSS size as attributes, on a resize and when its pixel-ratio observer
    // reports, which need not be followed by a render; so watch the attributes. The callback runs after xterm's change.
    if (screen && typeof MutationObserver !== 'undefined') {
      watch = new MutationObserver(check);
      watch.observe(screen, { subtree: true, attributes: true, attributeFilter: ['width', 'height', 'style'] });
    }
    check();
    return dispose;
  } catch {
    return () => undefined;
  }
}
