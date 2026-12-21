import type { Artifact, OneOffSession, ShelfEntry } from '@drums/protocol';
import { flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { effectScope, type EffectScope } from 'vue';
import { useArtifacts } from '../stores/artifacts';
import { useHubTabs } from '../stores/hub-tabs';
import { useReviewShelf } from '../stores/review-shelf';
import { useUi } from '../stores/ui';
import { useWorkspaces } from '../stores/workspaces';
import { useMarkSeenOnOpen } from './useMarkSeenOnOpen';

const at = '2026-01-01T10:00:00.000Z';
const artifact = (id: string, versions: number[]): Artifact => ({
  id,
  title: id,
  kind: 'doc',
  renderer: 'html',
  createdAt: at,
  versions: versions.map((version) => ({ version, by: 'ag', note: '', at })),
});
const entry = (artifactId: string, version: number): ShelfEntry => ({
  workspace: 'w1',
  workspaceName: 'W1',
  artifact: artifactId,
  title: artifactId,
  version,
  by: 'ag',
  note: '',
  at,
});
const session: OneOffSession = {
  id: 's1',
  folder: '/tmp',
  title: 'S',
  status: 'idle',
  open: true,
  cost: { inputTokens: 0, outputTokens: 0, costUsd: 0 },
  createdAt: at,
  lastActiveAt: at,
} as unknown as OneOffSession;

let visibility: DocumentVisibilityState;
let posts: string[];
let scope: EffectScope;

const setVisibility = (state: DocumentVisibilityState) => {
  visibility = state;
  document.dispatchEvent(new Event('visibilitychange'));
};

beforeEach(() => {
  setActivePinia(createPinia());
  window.location.hash = '#/w/w1';
  visibility = 'visible';
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
  posts = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, init?: RequestInit) => {
      if (init?.method === 'POST') posts.push(path);
      return new Response(null, { status: 204 });
    }),
  );
  useWorkspaces().currentId = 'w1';
  useArtifacts().load([artifact('a1', [1, 2])]);
  useReviewShelf().entries = [entry('a1', 2)];
  useUi().page = 'workspace';
});
afterEach(() => {
  scope?.stop();
  vi.unstubAllGlobals();
  window.location.hash = '';
});

const start = () => {
  scope = effectScope();
  scope.run(() => useMarkSeenOnOpen());
};
const waiting = () => useReviewShelf().entryFor('w1', 'a1') !== undefined;

describe('useMarkSeenOnOpen (rule r3)', () => {
  it('marks the latest version seen when it is on screen', async () => {
    start();
    useArtifacts().open('a1');
    await flushPromises();
    expect(waiting()).toBe(false);
    expect(posts).toEqual(['/api/workspaces/w1/artifacts/a1/seen']);
  });

  it('marks nothing while Mission Control is the page', async () => {
    useUi().page = 'mission';
    start();
    useArtifacts().open('a1');
    await flushPromises();
    expect(waiting()).toBe(true);
    useUi().page = 'workspace';
    await flushPromises();
    expect(waiting()).toBe(false);
  });

  it('marks nothing while a session tab is on top', async () => {
    const tabs = useHubTabs();
    tabs.sessions = [session];
    tabs.replaceRoute('#/s/s1');
    start();
    useArtifacts().open('a1');
    await flushPromises();
    expect(waiting()).toBe(true);
    tabs.replaceRoute('#/w/w1');
    await flushPromises();
    expect(waiting()).toBe(false);
  });

  it('marks nothing for an older version', async () => {
    start();
    useArtifacts().open('a1', 1);
    await flushPromises();
    expect(waiting()).toBe(true);
    expect(posts).toEqual([]);
  });

  it('waits while the browser tab is hidden, and marks when the user comes back', async () => {
    start();
    setVisibility('hidden');
    useArtifacts().open('a1');
    await flushPromises();
    expect(waiting()).toBe(true);
    setVisibility('visible');
    await flushPromises();
    expect(waiting()).toBe(false);
  });
});
