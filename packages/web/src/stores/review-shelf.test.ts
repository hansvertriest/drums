import type { ShelfEntry } from '@drums/protocol';
import { flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useReviewShelf } from './review-shelf';

const at = '2026-01-01T10:00:00.000Z';
const entry = (workspace: string, artifact: string, version: number): ShelfEntry => ({
  workspace,
  workspaceName: `Workspace ${workspace}`,
  artifact,
  title: `Artifact ${artifact}`,
  version,
  by: 'ag',
  note: 'note',
  at,
});
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

let shelf: ShelfEntry[];
let calls: string[];

beforeEach(() => {
  setActivePinia(createPinia());
  shelf = [entry('w1', 'a1', 2), entry('w1', 'a2', 1), entry('w2', 'a1', 3)];
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? 'GET'} ${path}${init?.body ? ` ${String(init.body)}` : ''}`);
      if (path === '/api/review-shelf') return json(shelf);
      if (path.endsWith('/seen')) return new Response(null, { status: 204 });
      throw new Error(`Unexpected ${path}`);
    }),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the review shelf in the browser', () => {
  it('loads on start, and answers per artifact and per workspace', async () => {
    const store = useReviewShelf();
    store.start();
    await flushPromises();
    expect(store.loaded).toBe(true);
    expect(store.entryFor('w1', 'a1')?.version).toBe(2);
    expect(store.entryFor('w2', 'a2')).toBeUndefined();
    expect(store.countIn('w1')).toBe(2);
    expect(store.countIn('w3')).toBe(0);
    store.stop();
  });

  it('drops an entry at once on mark seen, and tells the server', async () => {
    const store = useReviewShelf();
    await store.refresh();
    await store.markSeen('w1', 'a1', 2);
    expect(store.entryFor('w1', 'a1')).toBeUndefined();
    expect(store.countIn('w1')).toBe(1);
    expect(calls).toContain(`POST /api/workspaces/w1/artifacts/a1/seen ${JSON.stringify({ version: 2 })}`);
  });

  it('keeps an entry marked seen gone when a refresh from before the mark answers late', async () => {
    const store = useReviewShelf();
    await store.refresh();
    const before = [...shelf];
    let answer: (response: Response) => void = () => {};
    vi.mocked(fetch).mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    const late = store.refresh();
    await store.markSeen('w1', 'a1', 2);
    answer(json(before));
    await late;
    expect(store.entryFor('w1', 'a1')).toBeUndefined();
    // A newer version still comes.
    shelf = [entry('w1', 'a1', 3)];
    await store.refresh();
    expect(store.entryFor('w1', 'a1')?.version).toBe(3);
  });

  it('drops what another device saw, but not a newer version', async () => {
    const store = useReviewShelf();
    await store.refresh();
    store.onEvent({ type: 'artifact.seen', workspace: 'w1', artifact: 'a1', version: 1 });
    expect(store.entryFor('w1', 'a1')?.version).toBe(2);
    store.onEvent({ type: 'artifact.seen', workspace: 'w1', artifact: 'a1', version: 2 });
    expect(store.entryFor('w1', 'a1')).toBeUndefined();
  });

  it('refetches once for a burst of new versions', async () => {
    vi.useFakeTimers();
    const store = useReviewShelf();
    await store.refresh();
    calls = [];
    shelf = [...shelf, entry('w2', 'a9', 1)];
    for (let i = 0; i < 5; i++) store.onEvent({ type: 'workspaces.changed', workspace: 'w2' });
    await vi.advanceTimersByTimeAsync(300);
    expect(calls).toEqual(['GET /api/review-shelf']);
    expect(store.entryFor('w2', 'a9')).toBeDefined();
  });
});
