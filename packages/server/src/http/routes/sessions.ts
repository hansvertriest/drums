import { AnswerPermissionRequest, CreateSessionRequest, OneOffSessionId, SendSessionMessageRequest, UpdateSessionRequest, type SessionDetail, type SessionList } from '@drums/protocol';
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

/** One-off sessions: plain Claude Code sessions that belong to no workspace. Their live events go on `GET /api/events`. */
export const sessionRoutes: RouteGroup = {
  path: '/api/sessions',
  create({ services: { sessions } }) {
    return new Hono()
      .post('/', async (c) => {
        const { folder, message, trust } = await parseBody(c, CreateSessionRequest);
        return c.json(await sessions.create(folder, message, { trust: trust === true }), 201);
      })
      .get('/', async (c) => c.json((await sessions.list()) satisfies SessionList))
      .get('/:id', async (c) => c.json((await sessions.get(sessionParam(c))) satisfies SessionDetail))
      .patch('/:id', async (c) => {
        const change = await parseBody(c, UpdateSessionRequest);
        return c.json(await sessions.update(sessionParam(c), change));
      })
      .post('/:id/messages', async (c) => {
        const { text } = await parseBody(c, SendSessionMessageRequest);
        return c.json(await sessions.send(sessionParam(c), text));
      })
      .post('/:id/interrupt', async (c) => {
        await sessions.interrupt(sessionParam(c));
        return c.body(null, 204);
      })
      .post('/:id/permissions/:requestId', async (c) => {
        const { decision } = await parseBody(c, AnswerPermissionRequest);
        await sessions.respondPermission(sessionParam(c), c.req.param('requestId'), decision);
        return c.body(null, 204);
      });
  },
};
