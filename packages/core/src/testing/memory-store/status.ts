import type { StatusMark } from '@drums/protocol';
import type { StatusStore } from '../../ports/store.js';
import { clone } from './clone.js';

export function createMemoryStatusStore(): StatusStore {
  const marks = new Map<string, StatusMark[]>();
  return {
    async appendStatusMark(workspace, draft) {
      const list = marks.get(workspace) ?? [];
      const mark = { ...draft, seq: list.length + 1 };
      marks.set(workspace, [...list, mark]);
      return clone(mark);
    },
    listStatusMarks: async (workspace) => clone(marks.get(workspace) ?? []),
  };
}
