import { WORKSPACES_CHANGED, type DomainEvent, type HubEvent } from '@drums/protocol';
import { Hono } from 'hono';
import type { RouteGroup } from './route-group.js';
import { serveEvents } from './stream.js';

type Projection = { [T in DomainEvent['type']]?: (event: Extract<DomainEvent, { type: T }>) => HubEvent | undefined };

/** Content-free: what Mission Control shows of that workspace (its status, cost or what waits in it) may have changed. */
const changed = (event: { workspace: string }): HubEvent => ({ type: WORKSPACES_CHANGED, workspace: event.workspace });

/**
 * What the hub stream carries, by domain event type: the event as it goes out, or undefined to leave it off.
 * To put more on the stream, add a member to `HubEvent` and its line here. Workspace content stays off it:
 * a new version goes out as the summary the review shelf shows.
 */
const TO_HUB: Projection = {
  'session.added': (event) => event,
  'session.updated': (event) => event,
  'session.event': (event) => event,
  'artifact.version': ({ workspace, artifact, version }) => {
    const found = artifact.versions.find((v) => v.version === version);
    return found && { type: 'artifact.version', workspace, artifact: artifact.id, title: artifact.title, version, by: found.by, note: found.note, at: found.at };
  },
  'artifact.seen': (event) => event,
  'artifact.archived': changed,
  'agent.added': changed,
  'agent.status': changed,
  'agent.closed': changed,
  'agent.reopened': changed,
  'agent.turn': changed,
  'workspace.changed': changed,
  'permission.changed': changed,
  'post.created': changed,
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
