import { InvalidError, type TerminalAttachment, type TerminalClient } from '@drums/core';
import { OneOffSessionId, TerminalClientFrame, type TerminalServerFrame } from '@drums/protocol';
import { Hono } from 'hono';
import type { WSContext } from 'hono/ws';
import type { RouteGroup } from '../route-group.js';

const OPEN = 1;
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * `GET /api/sessions/:id/terminal`, upgraded to a WebSocket that carries `terminal-frame`s as JSON text.
 * The upgrade request goes through the app like any API request, so the host and origin guard on `/api/*`
 * refuses it before anything starts (r8). Opening the socket attaches it, starting or resuming Claude Code if needed.
 */
export const terminalRoutes: RouteGroup = {
  path: '/api/sessions',
  create({ services: { sessions }, upgradeWebSocket }) {
    const routes = new Hono();
    if (!upgradeWebSocket) return routes;
    return routes.get(
      '/:id/terminal',
      async (c, next) => {
        const parsed = OneOffSessionId.safeParse(c.req.param('id'));
        if (!parsed.success) throw new InvalidError('Invalid id.');
        // An unknown session is a 404, not a socket.
        await sessions.get(parsed.data);
        await next();
      },
      upgradeWebSocket((c) => {
        const id = c.req.param('id') ?? '';
        let attachment: TerminalAttachment | undefined;
        let closed = false;
        /** Attaching and restarting, one at a time, so frames never go to a stale attachment. */
        let queue = Promise.resolve();

        const clientOf = (ws: WSContext): TerminalClient => ({
          send(frame: TerminalServerFrame) {
            if (ws.readyState === OPEN) ws.send(JSON.stringify(frame));
          },
        });
        const connect = (ws: WSContext, fresh = false) => {
          queue = queue.then(async () => {
            if (closed) return;
            const client = clientOf(ws);
            try {
              attachment?.detach();
              attachment = undefined;
              if (fresh) await sessions.startFresh(id);
              const next = await sessions.attach(id, client);
              if (closed) next.detach();
              else attachment = next;
            } catch (error) {
              client.send({ type: 'exit', error: message(error) });
            }
          });
        };

        return {
          onOpen: (_event, ws) => connect(ws),
          onMessage(event, ws) {
            const parsed = typeof event.data === 'string' ? TerminalClientFrame.safeParse(safeJson(event.data)) : undefined;
            if (!parsed?.success) return;
            const frame = parsed.data;
            if (frame.type === 'input') attachment?.input(frame.data);
            else if (frame.type === 'resize') attachment?.resize(frame.cols, frame.rows);
            else connect(ws, frame.fresh === true);
          },
          onClose() {
            closed = true;
            attachment?.detach();
            attachment = undefined;
          },
        };
      }),
    );
  },
};

const safeJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};
