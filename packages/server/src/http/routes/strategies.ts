import { InvalidError } from '@drums/core';
import { CreateStrategyRequest, StrategyDraft, StrategyId, type Strategy, type StrategyList, type StrategySuggestion, type StrategyVersion } from '@drums/protocol';
import { Hono, type Context } from 'hono';
import type { RouteGroup } from '../route-group.js';
import { parseBody } from '../validate.js';

const idParam = (c: Context) => {
  const parsed = StrategyId.safeParse(c.req.param('id'));
  if (!parsed.success) throw new InvalidError('Invalid strategy.');
  return parsed.data;
};

const versionParam = (c: Context) => {
  const version = Number(c.req.param('v'));
  if (!Number.isInteger(version) || version < 0) throw new InvalidError('Invalid version.');
  return version;
};

/** Strategies, for all workspaces. Saving makes a new version; workspaces keep the version they pinned. */
export const strategyRoutes: RouteGroup = {
  path: '/api/strategies',
  create({ services }) {
    const strategies = services.strategies;
    return new Hono()
      .get('/', async (c) => c.json((await strategies.list()) satisfies StrategyList))
      // Before `/:id`, which would take "suggest" for an id.
      .get('/suggest', async (c) => {
        const goal = (c.req.query('goal') ?? '').trim().slice(0, 20_000);
        if (!goal) throw new InvalidError('Give a goal to suggest a strategy for.');
        return c.json((await services.workspaces.suggestStrategy(goal)) satisfies StrategySuggestion);
      })
      .post('/', async (c) => c.json((await strategies.create(await parseBody(c, CreateStrategyRequest))) satisfies Strategy, 201))
      .get('/:id', async (c) => c.json((await strategies.get(idParam(c))) satisfies Strategy))
      .get('/:id/versions/:v', async (c) => c.json((await strategies.version(idParam(c), versionParam(c))) satisfies StrategyVersion))
      .put('/:id', async (c) => c.json((await strategies.save(idParam(c), await parseBody(c, StrategyDraft))) satisfies Strategy))
      .delete('/:id', async (c) => {
        await strategies.remove(idParam(c));
        return c.body(null, 204);
      })
      .post('/:id/reset', async (c) => c.json((await strategies.reset(idParam(c))) satisfies Strategy));
  },
};
