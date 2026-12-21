import type { ReviewShelf } from '@drums/protocol';
import { Hono } from 'hono';
import type { RouteGroup } from '../route-group.js';

/** What waits for the user's eyes across all workspaces. A seen mark is set on the artifact: `POST …/artifacts/:id/seen`. */
export const reviewShelfRoutes: RouteGroup = {
  path: '/api/review-shelf',
  create({ services }) {
    return new Hono().get('/', async (c) => c.json((await services.reviewShelf.list()) satisfies ReviewShelf));
  },
};
