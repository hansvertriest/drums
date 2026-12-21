import type { FolderList } from '@drums/protocol';
import { Hono } from 'hono';
import type { RouteGroup } from '../route-group.js';

/** Folders a one-off session may start in, for the new tab's quick picks: the configured repos, by path. No browsing. */
export const folderRoutes: RouteGroup = {
  path: '/api/folders',
  create({ projectFolders = [] }) {
    return new Hono().get('/', (c) => c.json([...projectFolders] satisfies FolderList));
  },
};
