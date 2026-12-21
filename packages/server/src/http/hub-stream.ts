import type { DomainEvent, HubEvent } from '@drums/protocol';
import { Hono } from 'hono';
import type { RouteGroup } from './route-group.js';
import { serveEvents } from './stream.js';

type Projection = { [T in DomainEvent['type']]?: (event: Extract<DomainEvent, { type: T }>) => HubEvent | undefined };

/**
 * What the hub stream carries, by domain event type: the event as it goes out, or undefined to leave it off.
 * To put more on the stream, add a member to `HubEvent` and its line here: a summary of `artifact.version`,
 * say, rather than the whole version.
 */
const TO_HUB: Projection = {
  'session.added': (event) => event,
  'session.updated': (event) => event,
  'session.event': (event) => event,
};

export function toHubEvent(event: DomainEvent): HubEvent | undefined {
  const project = TO_HUB[event.type] as ((e: DomainEvent) => HubEvent | undefined) | undefined;
  return project?.(event);
}

/** Server-Sent Events that belong to no workspace: the hub's view across one-off sessions (and, later, workspaces). */
export const hubStreamRoutes: RouteGroup = {
  path: '/api/events',
  create({ events }) {
    return new Hono().get('/', (c) =>
      serveEvents(c, (enqueue) =>
        events.onAny((event) => {
          const hub = toHubEvent(event);
          if (hub) enqueue({ data: JSON.stringify(hub) });
        }),
      ),
    );
  },
};
