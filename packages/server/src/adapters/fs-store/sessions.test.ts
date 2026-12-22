import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { OneOffSession } from '@drums/protocol';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFsSessionStore } from './sessions.js';

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'drums-session-store-'));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const at = '2026-01-01T00:00:00.000Z';
const session: OneOffSession = {
  id: 's1',
  folder: '/home/me/app',
  claudeSessionId: 'c1',
  title: 'New session',
  status: 'exited',
  open: true,
  cost: { costUsd: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, turns: 0 },
  createdAt: at,
  lastActiveAt: at,
};

describe('fs session store', () => {
  it('keeps sessions, and changes them one at a time', async () => {
    const store = createFsSessionStore(root);
    await store.createSession(session);
    await expect(store.createSession(session)).rejects.toThrow(/already exists/);
    await Promise.all(Array.from({ length: 10 }, () => store.updateSession('s1', (s) => ({ ...s, cost: { ...s.cost, turns: s.cost.turns + 1 } }))));
    expect(await store.listSessions()).toEqual([{ ...session, cost: { ...session.cost, turns: 10 } }]);
  });

  it('reads a session the SDK path wrote as a terminal session, and writes it so on its next change', async () => {
    const store = createFsSessionStore(root);
    mkdirSync(join(root, 'old'));
    writeFileSync(join(root, 'old', 'session.json'), JSON.stringify({ ...session, claudeSessionId: undefined, id: 'old', status: 'idle', backendSessionId: 'b1' }));
    expect(await store.getSession('old')).toEqual({ ...session, id: 'old', claudeSessionId: 'b1', begun: true });
    await store.updateSession('old', (s) => ({ ...s, title: 'Renamed' }));
    expect(JSON.parse(readFileSync(join(root, 'old', 'session.json'), 'utf8'))).toMatchObject({ claudeSessionId: 'b1', status: 'exited', title: 'Renamed' });
  });

  it('refuses a crafted id before it builds a path', async () => {
    const store = createFsSessionStore(root);
    await expect(store.getSession('../escape')).rejects.toThrow();
    await expect(store.createSession({ ...session, id: '../escape' })).rejects.toThrow();
    await expect(store.updateSession('a/b', (s) => s)).rejects.toThrow();
  });
});
