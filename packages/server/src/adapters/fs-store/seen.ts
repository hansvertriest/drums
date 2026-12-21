import { createTurns, type SeenStore } from '@drums/core';
import { ArtifactSeen } from '@drums/protocol';
import { z } from 'zod';
import { readJson, toJson, writeAtomic } from './files.js';
import type { createPaths } from './paths.js';

const SeenFile = z.array(ArtifactSeen);

/** `.drums/seen.json`: the user's seen mark per artifact, rewritten atomically, one change at a time per workspace. */
export function createSeenStore(paths: ReturnType<typeof createPaths>): SeenStore {
  const inTurn = createTurns();
  const listSeen: SeenStore['listSeen'] = async (workspace) => (await readJson(paths.seen(workspace), SeenFile)) ?? [];
  return {
    listSeen,
    raiseSeen: (workspace, artifact, version, at) =>
      inTurn(workspace, async () => {
        const list = await listSeen(workspace);
        const current = list.find((mark) => mark.artifact === artifact);
        if (current && current.version >= version) return current;
        const next = { workspace, artifact, version, at };
        await writeAtomic(paths.seen(workspace), toJson([...list.filter((mark) => mark.artifact !== artifact), next]));
        return next;
      }),
  };
}
