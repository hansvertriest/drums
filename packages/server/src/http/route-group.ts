import type { ArtifactKindRegistry, Clock, EventBus, Ids, RoleRegistry, Services, ToolRegistry } from '@drums/core';
import type { NodeWebSocket } from '@hono/node-ws';
import type { Hono } from 'hono';
import type { Speech, Synthesis } from './speech.js';

/** Everything a route group may use. Built once, in `main.ts`. */
export interface HttpDeps {
  clock: Clock;
  ids: Ids;
  /** The secret in the map's URLs: its frames have no origin to check, so this is what lets them in. */
  mapToken: string;
  /** The interface the server is bound to. */
  host: string;
  /** Extra hostnames this server answers to, for a proxy in front of it. */
  allowedHosts: readonly string[];
  events: EventBus;
  roles: RoleRegistry;
  tools: ToolRegistry;
  artifactKinds: ArtifactKindRegistry;
  services: Services;
  /** Dictation, when a Whisper server is configured. */
  speech?: Speech;
  /** Reading replies aloud, when a TTS server is configured. */
  synthesis?: Synthesis;
  /** The configured repos' folders: quick picks for a one-off session. */
  projectFolders?: readonly string[];
  /** Turns a route into a WebSocket endpoint. `createApp` provides it. */
  upgradeWebSocket?: NodeWebSocket['upgradeWebSocket'];
}

export interface RouteGroup {
  /** Where it is mounted, e.g. `/api/workspaces`. */
  path: string;
  create(deps: HttpDeps): Hono;
}
