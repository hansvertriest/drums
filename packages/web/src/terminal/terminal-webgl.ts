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

/**
 * Draws the terminal with WebGL where it can: the DOM renderer leaves gaps between box-drawing characters, so Claude Code's
 * lines look dashed, while the WebGL renderer draws them as solid glyphs. Falls back to the DOM renderer when WebGL is
 * missing, when the addon fails to load, and when the context is lost. Gives a dispose for the addon; `wanted` says whether
 * the terminal is still shown once the addon has loaded.
 */
export async function useWebglRenderer(term: Terminal, wanted: () => boolean = () => true, load = () => import('@xterm/addon-webgl')): Promise<() => void> {
  if (!webglAvailable()) return () => undefined;
  try {
    const { WebglAddon } = await load();
    // The view may have gone while the addon loaded.
    if (!wanted()) return () => undefined;
    const addon = new WebglAddon();
    let disposed = false;
    const dispose = () => {
      if (disposed) return;
      disposed = true;
      addon.dispose();
    };
    // xterm goes back to its DOM renderer once the addon is gone.
    addon.onContextLoss(dispose);
    term.loadAddon(addon);
    return dispose;
  } catch {
    return () => undefined;
  }
}
