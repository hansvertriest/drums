import { serve } from '@hono/node-server';
import type { App } from './app.js';

export interface Listening {
  port: number;
  close(): Promise<void>;
}

export function listen({ app, websockets }: App, port: number, hostname: string): Promise<Listening> {
  return new Promise((resolve, reject) => {
    const server = serve({ fetch: app.fetch, port, hostname }, (info) => {
      server.off('error', reject);
      resolve({
        port: info.port,
        close: () =>
          new Promise((done, fail) => {
            server.close((error) => (error ? fail(error) : done()));
            // Event streams never finish on their own, and upgraded sockets aren't the server's any more.
            if ('closeAllConnections' in server) server.closeAllConnections();
            for (const socket of websockets.wss.clients) socket.terminate();
          }),
      });
    });
    websockets.injectWebSocket(server);
    server.once('error', reject);
  });
}
