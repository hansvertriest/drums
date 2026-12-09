import { fork, type ChildProcess } from 'node:child_process';
import { extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { InvalidError } from '@drums/core';
import type { HostCall, HostMessage, StartOptions } from './host-protocol.js';

/** The host next to this file: `host.ts` when running from source (tests), `host.js` once built. */
const HOST = fileURLToPath(new URL(`./host${extname(fileURLToPath(import.meta.url))}`, import.meta.url));

/** How long a dyffle process gets to stop cleanly before it is killed. */
const STOP_GRACE_MS = 10_000;

type Result<M extends HostCall['method']> = M extends 'labels' ? string[] : M extends 'views' ? string : M extends 'index' | 'model' | 'source' | 'review' ? string | undefined : undefined;

export type HostClient = Awaited<ReturnType<typeof startHost>>;

/**
 * Starts a dyffle session in a process of its own and returns a client for it. Rejects if the session can't
 * start (a missing base, say), and the process is gone then. If the process dies later, every call rejects.
 */
export async function startHost(options: StartOptions) {
  const child: ChildProcess = fork(HOST, [], {
    // Not the parent's flags: a test runner's loaders mean nothing to the host. Node runs `host.ts` as is.
    execArgv: ['--disable-warning=ExperimentalWarning'],
    stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
  });
  const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  const listeners = new Set<(event: string, data: unknown) => void>();
  let next = 0;
  let gone: Error | undefined;

  child.on('message', (message: HostMessage) => {
    if (message.type === 'event') {
      for (const listener of listeners) listener(message.event, message.data);
      return;
    }
    const waiting = pending.get(message.id);
    pending.delete(message.id);
    if (!waiting) return;
    if (message.ok) waiting.resolve(message.value);
    else waiting.reject(message.error.invalid ? new InvalidError(message.error.message) : new Error(message.error.message));
  });

  const exited = new Promise<void>((resolve) =>
    child.once('exit', (code, signal) => {
      gone = new Error(`The dyffle process for ${options.root} stopped${code ? ` with code ${code}` : signal ? ` on ${signal}` : ''}.`);
      for (const waiting of pending.values()) waiting.reject(gone);
      pending.clear();
      resolve();
    }),
  );

  const call = <M extends HostCall['method']>(method: M, ...args: Extract<HostCall, { method: M }>['args']): Promise<Result<M>> => {
    if (gone || !child.connected) return Promise.reject(gone ?? new Error('The dyffle process is not running.'));
    const id = ++next;
    return new Promise<Result<M>>((resolve, reject) => {
      pending.set(id, { resolve: resolve as (value: unknown) => void, reject });
      child.send({ id, method, args });
    });
  };

  const stop = async () => {
    if (gone) return;
    await call('stop').catch(() => undefined);
    child.disconnect();
    const killer = setTimeout(() => child.kill('SIGKILL'), STOP_GRACE_MS);
    killer.unref();
    await exited;
    clearTimeout(killer);
  };

  try {
    await call('start', options);
  } catch (error) {
    await stop();
    throw error;
  }

  return {
    call,
    subscribe(listener: (event: string, data: unknown) => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    stop,
    /** The process id, for tests and for logs. */
    pid: child.pid,
  };
}
