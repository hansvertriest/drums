/** @mechanic terminal-host */
import { spawn } from 'node-pty';
import type { SpawnPty } from './terminal-host.js';

/** Runs the spec's file directly with its arguments: node-pty execs it, no shell in between. */
export const spawnNodePty: SpawnPty = (spec, { cols, rows }) =>
  spawn(spec.file, spec.args, { name: 'xterm-256color', cols, rows, cwd: spec.cwd, env: spec.env });
