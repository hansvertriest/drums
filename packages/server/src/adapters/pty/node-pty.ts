/** @mechanic terminal-host */
import type * as NodePty from 'node-pty';
import type { Pty, SpawnPty } from './terminal-host.js';

/**
 * Signals the process's whole group: node-pty makes the child a session leader, so its group holds what it started
 * (shells, MCP servers) too. Falls back to the child alone where there is no such group.
 */
const signalGroup = (pid: number, signal: NodeJS.Signals, alone: () => void) => {
  try {
    process.kill(-pid, signal);
  } catch {
    try {
      alone();
    } catch {
      // Gone already.
    }
  }
};

/**
 * Loads node-pty, whose native build may be missing (on Linux it needs python, make and a C++ compiler). Without it
 * drums still starts: only spawning a terminal fails, with the reason, so the session shows it as its error.
 */
export async function loadNodePty(load: () => Promise<typeof NodePty> = () => import('node-pty')): Promise<SpawnPty> {
  try {
    return spawnWith((await load()).spawn);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return () => {
      throw new Error(`terminal support isn't built: ${reason}`);
    };
  }
}

/** Runs the spec's file directly with its arguments: node-pty execs it, no shell in between. */
const spawnWith =
  (spawn: typeof NodePty.spawn): SpawnPty =>
  (spec, { cols, rows }): Pty => {
    const pty = spawn(spec.file, spec.args, { name: 'xterm-256color', cols, rows, cwd: spec.cwd, env: spec.env });
    return {
      pid: pty.pid,
      onData: (listener) => void pty.onData(listener),
      onExit: (listener) => void pty.onExit(listener),
      write: (data) => pty.write(data),
      resize: (c, r) => pty.resize(c, r),
      kill: (signal = 'SIGHUP') => signalGroup(pty.pid, signal as NodeJS.Signals, () => pty.kill(signal)),
    };
  };
