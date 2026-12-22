import { describe, expect, it } from 'vitest';
import { createHarness, settle } from '../testing/harness.js';

describe('shutting drums down through services.close', () => {
  it('kills every terminal and leaves their sessions to resume on the next start', async () => {
    const { services, terminals, sessionStore } = createHarness();
    const a = await services.sessions.create('/code/app');
    const b = await services.sessions.create('/code/app');
    await services.close();
    expect(terminals.killed.sort()).toEqual([a.id, b.id].sort());
    // The hang-ups land after close: they are part of shutting down, not sessions that ended.
    terminals.exit(a.id, { code: 129 });
    terminals.exit(b.id, { code: 129 });
    await settle();
    expect((await sessionStore.getSession(a.id))?.status).toBe('running');
    expect((await sessionStore.getSession(b.id))?.status).toBe('running');
  });
});
