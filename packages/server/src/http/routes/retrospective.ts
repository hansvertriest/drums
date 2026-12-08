import type { Retrospective } from '@drums/protocol';
import { Hono } from 'hono';
import type { RouteGroup } from '../route-group.js';
import { workspaceParam } from '../validate.js';

/** What a job's retrospective is built on, computed in core. Orchestrated workspaces only. */
export const retrospectiveRoutes: RouteGroup = {
  path: '/api/workspaces/:ws/retrospective',
  create({ services }) {
    return new Hono()
      .get('/', async (c) => c.json((await services.tracking.retrospective(workspaceParam(c))) satisfies Retrospective))
      // Asks the orchestrator to write the retrospective now, finished or not.
      .post('/', async (c) => {
        await services.orchestrator.requestRetrospective(workspaceParam(c));
        return c.body(null, 202);
      });
  },
};
