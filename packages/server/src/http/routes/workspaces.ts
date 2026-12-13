import { BeginWorkspaceRequest, CreateWorkspaceRequest, type Agent, UpdateWorkspaceRequest, type Workspace, type WorkspaceList, type WorkspaceState } from '@drums/protocol';
import { Hono } from 'hono';
import type { RouteGroup } from '../route-group.js';
import { parseBody, workspaceParam } from '../validate.js';

export const workspaceRoutes: RouteGroup = {
  path: '/api/workspaces',
  create({ services }) {
    return new Hono()
      .get('/', async (c) => c.json((await services.workspaces.list()) satisfies WorkspaceList))
      .post('/', async (c) => {
        const request = await parseBody(c, CreateWorkspaceRequest);
        return c.json((await services.workspaces.create(request)) satisfies WorkspaceState, 201);
      })
      .get('/:ws', async (c) => c.json((await services.workspaces.state(workspaceParam(c))) satisfies WorkspaceState))
      .patch('/:ws', async (c) => {
        const change = await parseBody(c, UpdateWorkspaceRequest);
        return c.json((await services.workspaces.update(workspaceParam(c), change)) satisfies Workspace);
      })
      .post('/:ws/begin', async (c) => {
        const { goal } = await parseBody(c, BeginWorkspaceRequest);
        return c.json((await services.workspaces.begin(workspaceParam(c), goal)) satisfies Agent, 201);
      })
      .post('/:ws/archive', async (c) => {
        await services.workspaces.archive(workspaceParam(c));
        return c.body(null, 204);
      })
      .post('/:ws/restore', async (c) => {
        await services.workspaces.restore(workspaceParam(c));
        return c.body(null, 204);
      });
  },
};
