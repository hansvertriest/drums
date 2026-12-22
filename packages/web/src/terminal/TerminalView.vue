<script setup lang="ts">
/** @mechanic terminal-view */
import type { OneOffSession } from '@drums/protocol';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { KEYS, keySequence, openTerminalLink, type Key, type LinkState, type Probe, type SocketLike, type TerminalLink } from './terminal-link';
import { onThemeChange, terminalFont, terminalTheme } from './terminal-theme';
import { useWebglRenderer } from './terminal-webgl';

/**
 * One session's terminal: xterm.js on the session's WebSocket. Mounted only for the visible tab, so a hidden tab's
 * socket is closed and coming back replays the screen. After the process exits, a bar offers Restart, and Start fresh
 * when the session failed.
 */
const props = defineProps<{
  session: OneOffSession;
  /** Tests pass a fake socket. */
  socket?: (url: string) => SocketLike;
  /** Tests pass a fake answer to why a socket never opened. */
  probe?: Probe;
}>();

const host = ref<HTMLElement>();
const state = ref<LinkState>({ phase: 'connecting' });
const exit = computed(() => (state.value.phase === 'exited' ? state.value.exit : undefined));
/** Why it failed: the exit frame's reason, or the session's. */
const failure = computed(() => exit.value?.error ?? (props.session.status === 'error' ? props.session.error : undefined));
const exitText = computed(() => {
  if (failure.value) return failure.value;
  return exit.value?.code !== undefined ? `Claude Code exited (code ${exit.value.code}).` : 'Claude Code exited.';
});

let term: Terminal | undefined;
let link: TerminalLink | undefined;
let fit: FitAddon | undefined;
const cleanups: (() => void)[] = [];

const refit = () => {
  try {
    fit?.fit();
  } catch {
    // Not laid out yet: the next resize fits it.
  }
  link?.resize();
};

onMounted(() => {
  const t = new Terminal({ cursorBlink: true, fontFamily: terminalFont(), fontSize: 13, scrollback: 5000, theme: terminalTheme(), allowProposedApi: false });
  term = t;
  fit = new FitAddon();
  t.loadAddon(fit);
  t.open(host.value!);
  // The browser check reads the screen through this: the WebGL renderer leaves no text in the DOM.
  Object.assign(host.value!, { terminalText: () => screenText(t) });
  void useWebglRenderer(t, () => term === t).then((dispose) => {
    cleanups.push(dispose);
    if (term === t) refit();
  });
  link = openTerminalLink({
    session: props.session.id,
    socket: props.socket,
    probe: props.probe,
    screen: {
      reset: (data) => {
        t.reset();
        t.clear();
        if (data) t.write(data);
      },
      write: (data) => t.write(data),
      size: () => ({ cols: t.cols, rows: t.rows }),
    },
    onState: (next) => {
      state.value = next;
    },
  });
  const typed = t.onData((data) => link?.input(data));
  cleanups.push(() => typed.dispose());
  cleanups.push(onThemeChange(() => (t.options.theme = terminalTheme())));
  if (typeof ResizeObserver === 'function') {
    const observer = new ResizeObserver(() => refit());
    observer.observe(host.value!);
    cleanups.push(() => observer.disconnect());
  }
  refit();
  t.focus();
});

/** The rows in the terminal's buffer, scrollback included, as plain text. */
const screenText = (t: Terminal) => {
  const buffer = t.buffer.active;
  const rows: string[] = [];
  for (let i = 0; i < buffer.length; i++) rows.push(buffer.getLine(i)?.translateToString(true) ?? '');
  return rows.join('\n').trimEnd();
};

onBeforeUnmount(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  link?.dispose();
  term?.dispose();
  link = undefined;
  term = undefined;
});

const press = (key: Key) => {
  link?.input(keySequence(key, term?.modes.applicationCursorKeysMode ?? false));
  term?.focus();
};
const restart = (fresh = false) => {
  link?.restart(fresh);
  term?.focus();
};

defineExpose({ state });
</script>

<template>
  <div class="terminal-view">
    <!-- The padding sits outside the host: the fit addon sizes to the host's parent, whose border-box height would count it. -->
    <div class="screen"><div ref="host" class="host" data-terminal /></div>
    <div v-if="exit" class="exit" :class="{ failed: failure }" role="status">
      <span class="why">{{ exitText }}</span>
      <button type="button" class="restart" @click="restart()">Restart</button>
      <button v-if="failure" type="button" class="fresh" @click="restart(true)">Start fresh</button>
    </div>
    <p v-else-if="state.phase === 'refused'" class="offline refused" role="status">{{ state.reason }}</p>
    <p v-else-if="state.phase === 'offline'" class="offline" role="status">Reconnecting…</p>
    <!-- Only on touch screens (see the style): keys a phone keyboard lacks. Pointer down keeps the terminal's focus. -->
    <div class="keys" aria-label="Terminal keys">
      <button v-for="key in KEYS" :key="key" type="button" :data-key="key" @pointerdown.prevent @click="press(key)">{{ key }}</button>
    </div>
  </div>
</template>

<style scoped>
.terminal-view {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: var(--surface);
}
.screen {
  flex: 1;
  min-height: 0;
  padding: 8px 4px 4px 12px;
  overflow: hidden;
}
.host,
.screen :deep(.xterm) {
  height: 100%;
}
/* xterm's stylesheet paints the viewport black; it shows below the last row whenever the rows don't fill the box. */
.screen :deep(.xterm-viewport) {
  background-color: var(--surface);
}
.exit,
.offline {
  flex: none;
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 0;
  padding: 8px 14px;
  border-top: 1px solid var(--line);
  background: var(--surface-2);
  color: var(--muted);
  font: 12.5px var(--sans);
}
.exit.failed,
.refused {
  background: var(--del-bg);
  color: var(--del);
}
.why {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}
.exit button {
  flex: none;
  height: 28px;
  padding: 0 12px;
  border: 1px solid var(--stroke);
  border-radius: 8px;
  background: var(--surface);
  color: var(--ink);
  font: 500 12.5px var(--sans);
}
.exit .restart {
  border-color: var(--accent);
  background: var(--accent);
  color: var(--on-accent);
}
.keys {
  flex: none;
  display: none;
  gap: 4px;
  padding: 6px 8px calc(6px + env(safe-area-inset-bottom, 0px));
  border-top: 1px solid var(--line);
  background: var(--surface-2);
  overflow-x: auto;
}
.keys button {
  flex: 1 0 auto;
  /* Small enough that all eight fit a 390px phone; the bar still scrolls on narrower ones. */
  min-width: 34px;
  height: 34px;
  padding: 0 6px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--surface);
  color: var(--ink);
  font: 13px var(--mono);
}
@media (pointer: coarse) {
  .keys {
    display: flex;
  }
}
</style>
