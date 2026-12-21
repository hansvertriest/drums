import { WORKSPACES_CHANGED, type DomainEvent } from '@drums/protocol';
import type { Context } from 'hono';
import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import type { RouteGroup } from './route-group.js';
import { workspaceParam } from './validate.js';

const HEARTBEAT_MS = 15_000;

/** What changes a workspace's line in the strip: its status, the role that posted last, its cost, or that it came or went. */
const SUMMARY_EVENTS: ReadonlyArray<DomainEvent['type']> = ['agent.added', 'agent.status', 'agent.closed', 'agent.reopened', 'agent.turn', 'post.created', 'permission.changed', 'workspace.changed'];

export interface SseMessage {
  event?: string;
  data: string;
}

/**
 * An SSE response that writes what `subscribe` enqueues, in order, with a heartbeat, until the client goes.
 * `subscribe` returns what to undo then. Shared by the workspace stream and the hub stream.
 */
export function serveEvents(c: Context, subscribe: (enqueue: (message: SseMessage) => void) => () => void) {
  return streamSSE(c, async (stream) => {
    const pending: SseMessage[] = [];
    let wake = () => {};
    const enqueue = (message: SseMessage) => {
      pending.push(message);
      wake();
    };
    const unsubscribe = subscribe(enqueue);
    const heartbeat = setInterval(() => enqueue({ event: 'ping', data: '' }), HEARTBEAT_MS);
    let ended = false;
    stream.onAbort(() => {
      ended = true;
      wake();
    });
    try {
      await stream.writeSSE({ event: 'ready', data: '' });
      while (!ended) {
        const message = pending.shift();
        if (message) await stream.writeSSE(message);
        else await new Promise<void>((resolve) => (wake = resolve));
      }
    } finally {
      clearInterval(heartbeat);
      unsubscribe();
    }
  });
}

/**
 * Server-Sent Events: the domain events of one workspace, as plain messages. A second kind of
 * message says that any workspace's summary changed, so the strip stays live on this one
 * connection without other workspaces' content on it. `core` knows nothing of this.
 */
export const streamRoutes: RouteGroup = {
  path: '/api/workspaces/:ws/stream',
  create({ events, services }) {
    return new Hono().get('/', async (c) => {
      const workspace = workspaceParam(c);
      await services.workspaces.state(workspace);
      return serveEvents(c, (enqueue) => {
        const unsubscribe = events.onAny((event) => {
          if ('workspace' in event && event.workspace === workspace) enqueue({ data: JSON.stringify(event) });
          if (SUMMARY_EVENTS.includes(event.type)) enqueue({ event: WORKSPACES_CHANGED, data: '' });
        });
        // A connected page is what "open" means (spec §7): the workspace keeps its code sessions until a grace period after this ends.
        const leave = services.code.view(workspace);
        return () => {
          leave();
          unsubscribe();
        };
      });
    });
  },
};
