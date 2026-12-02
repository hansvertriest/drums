import type { AnswerSet, ArtifactMeta, ArtifactVersion } from '@drums/protocol';
import type { ArtifactStore } from '../../ports/store.js';
import { clone, key } from './clone.js';

export function createMemoryArtifactStore(): ArtifactStore {
  const artifacts = new Map<string, ArtifactMeta[]>();
  const versions = new Map<string, Array<{ meta: ArtifactVersion; content: string }>>();
  const answers = new Map<string, AnswerSet>();
  return {
    async createArtifact(workspace, artifact) {
      const list = artifacts.get(workspace) ?? [];
      const meta = { ...artifact, id: `a${list.length + 1}` };
      artifacts.set(workspace, [...list, meta]);
      return clone(meta);
    },
    listArtifacts: async (workspace) => clone(artifacts.get(workspace) ?? []),
    getArtifact: async (workspace, id) => clone(artifacts.get(workspace)?.find((a) => a.id === id)),
    async setArtifactArchived(workspace, id, archived) {
      const meta = artifacts.get(workspace)?.find((a) => a.id === id);
      if (!meta) return undefined;
      if (archived) meta.archived = true;
      else delete meta.archived;
      return clone(meta);
    },
    async addVersion(workspace, artifact, meta, content) {
      const list = versions.get(key(workspace, artifact)) ?? [];
      if (list.some((v) => v.meta.version === meta.version)) return false;
      versions.set(key(workspace, artifact), [...list, { meta, content }]);
      return true;
    },
    listVersions: async (workspace, artifact) => clone((versions.get(key(workspace, artifact)) ?? []).map((v) => v.meta)),
    readVersion: async (workspace, artifact, version) =>
      versions.get(key(workspace, artifact))?.find((v) => v.meta.version === version)?.content,
    getAnswers: async (workspace, artifact, version) => clone(answers.get(key(workspace, artifact, version))),
    saveAnswers: async (workspace, set) => void answers.set(key(workspace, set.artifact, set.version), clone(set)),
  };
}
