import { CreateSessionRequest, OneOffSessionId, UpdateSessionRequest, type OneOffSession, type SessionList } from '@drums/protocol';
import { InvalidError } from '@drums/core';
import type { Context } from 'hono';
import { Hono } from 'hono';
import type { RouteGroup } from '../route-group.js';
import { parseBody } from '../validate.js';

const sessionParam = (c: Context) => {
  const parsed = OneOffSessionId.safeParse(c.req.param('id'));
  if (!parsed.success) throw new InvalidError('Invalid id.');
  return parsed.data;
};

/** One-off sessions: plain Claude Code sessions that belong to no workspace. Their changes go on the hub stream; their terminal is `terminal.ts`. */
export const sessionRoutes: RouteGroup = {
  path: '/api/sessions',
  create({ services: { sessions } }) {
    return new Hono()
      .post('/', async (c) => {
        const { folder, message, trust } = await parseBody(c, CreateSessionRequest);
        return c.json(await sessions.create(folder, { trust: trust === true, ...(message !== undefined ? { first: message } : {}) }), 201);
      })
      .get('/', async (c) => c.json((await sessions.list()) satisfies SessionList))
      .get('/:id', async (c) => c.json((await sessions.get(sessionParam(c))) satisfies OneOffSession))
      .patch('/:id', async (c) => {
        const change = await parseBody(c, UpdateSessionRequest);
        return c.json(await sessions.update(sessionParam(c), change));
      });
  },
};
