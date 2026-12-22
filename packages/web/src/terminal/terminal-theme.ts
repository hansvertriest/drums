/** @mechanic terminal-view */
import type { ITheme } from '@xterm/xterm';

/** The app's colour tokens as an xterm theme, read from the page as it is styled now (light or dark). */
export function terminalTheme(root: Element = document.documentElement): ITheme {
  const style = getComputedStyle(root);
  const token = (name: string, fallback: string) => style.getPropertyValue(`--${name}`).trim() || fallback;
  const ink = token('ink', '#18202B');
  const muted = token('muted', '#535D6B');
  return {
    background: token('surface', '#F8FAFB'),
    foreground: ink,
    cursor: token('accent', '#3B4FD8'),
    cursorAccent: token('surface', '#F8FAFB'),
    selectionBackground: token('accent-soft', '#E2E6FB'),
    // Black and white sit next to the page's own text colours, so either reads in light and in dark mode.
    black: token('edge', '#748397'),
    brightBlack: muted,
    red: token('del', '#B03731'),
    brightRed: token('del', '#B03731'),
    green: token('add', '#157548'),
    brightGreen: token('add', '#157548'),
    yellow: token('mod', '#905807'),
    brightYellow: token('dec', token('mod', '#905807')),
    blue: token('accent', '#3B4FD8'),
    brightBlue: token('accent', '#3B4FD8'),
    magenta: token('kw', '#7B3FD0'),
    brightMagenta: token('pr', token('kw', '#7B3FD0')),
    cyan: token('str', '#0F7F70'),
    brightCyan: token('str', '#0F7F70'),
    white: muted,
    brightWhite: ink,
  };
}

/** The page's monospace font stack, for the terminal. */
export const terminalFont = (root: Element = document.documentElement) =>
  getComputedStyle(root).getPropertyValue('--mono').trim() || 'ui-monospace, Menlo, Consolas, monospace';

/** Call `change` whenever the page switches between light and dark: the system setting, or the `data-theme` attribute. */
export function onThemeChange(change: () => void, root: HTMLElement = document.documentElement): () => void {
  const media = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: dark)') : undefined;
  media?.addEventListener?.('change', change);
  const observer = typeof MutationObserver === 'function' ? new MutationObserver(change) : undefined;
  observer?.observe(root, { attributes: true, attributeFilter: ['data-theme'] });
  return () => {
    media?.removeEventListener?.('change', change);
    observer?.disconnect();
  };
}
