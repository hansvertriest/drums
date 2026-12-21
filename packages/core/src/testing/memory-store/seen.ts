import type { ArtifactSeen } from '@drums/protocol';
import type { SeenStore } from '../../ports/store.js';
import { clone } from './clone.js';

export function createMemorySeenStore(): SeenStore {
  const marks = new Map<string, ArtifactSeen[]>();
  return {
    listSeen: async (workspace) => clone(marks.get(workspace) ?? []),
    async raiseSeen(workspace, artifact, version, at) {
      const list = marks.get(workspace) ?? [];
      const current = list.find((mark) => mark.artifact === artifact);
      if (current && current.version >= version) return clone(current);
      const next = { workspace, artifact, version, at };
      marks.set(workspace, [...list.filter((mark) => mark.artifact !== artifact), next]);
      return clone(next);
    },
  };
}
