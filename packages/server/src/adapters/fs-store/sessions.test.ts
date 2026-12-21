import { mkdtempSync, rmSync } from 'node:fs';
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
  title: 'New session',
  status: 'idle',
  open: true,
  cost: { costUsd: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, turns: 0 },
  createdAt: at,
  lastActiveAt: at,
};

describe('fs session store', () => {
  it('gives racing appends unique, gapless seqs', async () => {
    const store = createFsSessionStore(root);
    await store.createSession(session);
    const entries = await Promise.all(Array.from({ length: 25 }, (_, i) => store.appendSessionEntry('s1', { kind: 'assistant', text: `${i}`, at })));
    expect(new Set(entries.map((e) => e.seq)).size).toBe(25);
    expect((await store.listSessionEntries('s1')).map((e) => e.seq)).toEqual(Array.from({ length: 25 }, (_, i) => i + 1));
  });

  it('refuses a crafted id before it builds a path', async () => {
    const store = createFsSessionStore(root);
    await expect(store.getSession('../escape')).rejects.toThrow();
    await expect(store.createSession({ ...session, id: '../escape' })).rejects.toThrow();
    await expect(store.appendSessionEntry('a/b', { kind: 'user', text: 'x', at })).rejects.toThrow();
  });
});
