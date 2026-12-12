import type { CodeReview, CodeReviewEventType, CodeReviewSession } from '@drums/core';
import type { Index } from 'dyffle';
import { z } from 'zod';
import { startHost, type HostClient } from './host-client.js';
import { impactOf } from './impact.js';
import { checkOf, toCodeModel, type ModelParts } from './model.js';
import { pendingReview } from './reviews.js';
import { viewerHtml } from './viewer.js';

const EventType = z.enum(['views', 'status', 'review']) satisfies z.ZodType<CodeReviewEventType>;

export interface DyffleOptions {
  /** One folder for all sessions' base indexes, so worktrees of one commit share theirs. */
  baseCacheDir: string;
}

/** A listener's failure stays here: it must not stop the others, nor the stream from the host. */
const guarded =
  <A extends unknown[]>(listener: (...args: A) => void) =>
  (...args: A) => {
    try {
      listener(...args);
    } catch (error) {
      console.error('drums: a dyffle listener failed', error);
    }
  };

function createSession(host: HostClient): CodeReviewSession {
  /** Catch up with the working tree. The loop would get there within a second; agents ask right after an edit. */
  const tick = () => host.call('tick').catch((error: unknown) => console.error('drums: dyffle could not rebuild', error));
  /** The live index's model and design, caught up with the working tree. */
  const modelParts = async (): Promise<ModelParts> => {
    await tick();
    const json = await host.call('model');
    return json === undefined ? {} : (JSON.parse(json) as ModelParts);
  };
  /** The live index, up to date with the working tree. */
  const current = async (): Promise<Index | undefined> => {
    await tick();
    const json = await host.call('index', 0);
    return json === undefined ? undefined : (JSON.parse(json) as Index);
  };

  return {
    map: {
      labels: () => host.call('labels'),
      index: (i) => host.call('index', i),
      views: () => host.call('views'),
      source: (key, path) => host.call('source', key, path),
      review: (key) => host.call('review', key),
      saveReview: async (key, json, client) => void (await host.call('saveReview', key, json, client)),
      subscribe: (send) => host.subscribe(guarded(send)),
    },
    subscribe: (listener) =>
      host.subscribe(
        guarded((event: string) => {
          const parsed = EventType.safeParse(event);
          if (parsed.success) listener(parsed.data);
        }),
      ),
    async impact(target) {
      const index = await current();
      return index ? impactOf(index, target) : { status: 'not-found', message: 'The branch has not been indexed yet.' };
    },
    model: async () => toCodeModel(await modelParts()),
    modelCheck: async () => checkOf(await modelParts()),
    stop: () => host.stop(),
  };
}

/**
 * One dyffle `LiveSession` per worktree, each in a process of its own (`host.ts`), so indexing never slows
 * the server or the other sessions, and a crash takes down only its own map. The only folder that imports dyffle.
 */
export function createDyffleCodeReview({ baseCacheDir }: DyffleOptions): CodeReview {
  return {
    async open({ worktree, baseRef, viewerUrl, design }) {
      return createSession(await startHost({ root: worktree, baseRef, baseCacheDir, viewerUrl, design }));
    },
    viewerHtml,
    pendingReview,
  };
}
