import { Hono } from 'hono';
import type { RouteGroup } from '../route-group.js';
import { workspaceParam } from '../validate.js';

/** Messages and Send groups held for a running agent (spec §5.2). */
export const heldRoutes: RouteGroup = {
  path: '/api/workspaces/:ws/held',
  create({ services }) {
    return new Hono().delete('/:id', async (c) => {
      await services.agents.cancelHeld(workspaceParam(c), c.req.param('id'));
      return c.body(null, 204);
    });
  },
};
