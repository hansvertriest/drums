import type { StatusStore } from '@drums/core';
import { StatusMark } from '@drums/protocol';
import type { createPaths } from './paths.js';
import { createSequence } from './sequence.js';

export function createStatusStore(paths: ReturnType<typeof createPaths>): StatusStore {
  const marks = (workspace: string) => createSequence(() => paths.status(workspace), StatusMark);
  return {
    appendStatusMark: (workspace, draft) => marks(workspace).append(draft),
    listStatusMarks: (workspace) => marks(workspace).list(),
  };
}
