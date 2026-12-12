import type { BlockSwitches, Workspace, WorkspaceId } from '@drums/protocol';
import type { TurnCheckRegistry } from '../agents/turn-checks/registry.js';
import { modelRuleBlocks } from '../code/model.js';
import { InvalidError, NotFoundError } from '../errors.js';
import { overviewSections } from '../overview/overview.js';
import type { WorkspaceStore } from '../ports/store.js';
import { FIXED_BLOCKS, isSwitchable } from './switchable.js';

/** Every id a workspace can switch off. */
export const switchableIds = (checks: TurnCheckRegistry): string[] =>
  [...overviewSections.map((section) => section.id), ...Object.values(modelRuleBlocks).map((block) => block.id), ...checks.list().map((check) => `nudge:${check.id}`)].filter(isSwitchable);

export type BlockSwitchService = ReturnType<typeof createBlockSwitches>;

export function createBlockSwitches({ store, checks }: { store: WorkspaceStore; checks: TurnCheckRegistry }) {
  return {
    async get(workspace: WorkspaceId): Promise<BlockSwitches> {
      const found = await store.getWorkspace(workspace);
      if (!found) throw new NotFoundError(`No workspace ${workspace}.`);
      return { off: found.blocksOff ?? [] };
    },
    async set(workspace: WorkspaceId, id: string, on: boolean): Promise<BlockSwitches> {
      if (FIXED_BLOCKS.includes(id)) throw new InvalidError(`${id} can't be switched off: drums needs it.`);
      if (!switchableIds(checks).includes(id)) throw new InvalidError(`${id} is not a block that can be switched: only overview sections, model rules and nudges can.`);
      if (!(await store.getWorkspace(workspace))) throw new NotFoundError(`No workspace ${workspace}.`);
      const updated = await store.updateWorkspace(workspace, (w) => {
        const off = new Set(w.blocksOff ?? []);
        if (on) off.delete(id);
        else off.add(id);
        const next: Workspace = { ...w, blocksOff: [...off].sort() };
        if (off.size === 0) delete next.blocksOff;
        return next;
      });
      return { off: updated.blocksOff ?? [] };
    },
  };
}
