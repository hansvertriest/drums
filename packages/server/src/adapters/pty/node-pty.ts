/** @mechanic terminal-host */
import { spawn } from 'node-pty';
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

/** Runs the spec's file directly with its arguments: node-pty execs it, no shell in between. */
export const spawnNodePty: SpawnPty = (spec, { cols, rows }): Pty => {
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
