import type { WorkspaceMetrics } from '@drums/protocol';
import { Hono } from 'hono';
import type { RouteGroup } from '../route-group.js';
import { workspaceParam } from '../validate.js';

/** A workspace's metrics, computed in core. `metrics.changed` on the stream says when to fetch again. */
export const metricsRoutes: RouteGroup = {
  path: '/api/workspaces/:ws/metrics',
  create({ services }) {
    return new Hono().get('/', async (c) => c.json((await services.tracking.metrics(workspaceParam(c))) satisfies WorkspaceMetrics));
  },
};
