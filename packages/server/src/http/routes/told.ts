import { SetBlockSwitch, type BlockSwitches, type ToldTurns } from '@drums/protocol';
import { Hono } from 'hono';
import type { RouteGroup } from '../route-group.js';
import { agentParam, parseBody, workspaceParam } from '../validate.js';

/** What drums sent an agent, turn by turn, in labelled parts. */
export const toldRoutes: RouteGroup = {
  path: '/api/workspaces/:ws/agents/:a/told',
  create({ services }) {
    return new Hono().get('/', async (c) => c.json((await services.told.list(workspaceParam(c), agentParam(c))) satisfies ToldTurns));
  },
};

/** The per-turn blocks a workspace leaves out. A change applies from the next turn. */
export const switchRoutes: RouteGroup = {
  path: '/api/workspaces/:ws/switches',
  create({ services }) {
    return new Hono()
      .get('/', async (c) => c.json((await services.blockSwitches.get(workspaceParam(c))) satisfies BlockSwitches))
      .put('/', async (c) => {
        const { id, on } = await parseBody(c, SetBlockSwitch);
        return c.json((await services.blockSwitches.set(workspaceParam(c), id, on)) satisfies BlockSwitches);
      });
  },
};
