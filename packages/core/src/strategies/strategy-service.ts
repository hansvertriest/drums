/**
 * @mechanic strategies
 * @responsibility Keep strategies, built-in and saved, as versions, and apply the changes a retrospective proposes.
 * @hides How built-ins merge with stored versions, and that a proposal only applies from the user's sent answer.
 * @interface list, get, create and save strategies; propose and apply changes to strategies and role prompts.
 * @dependsOn registry
 */
import type { CreateStrategyRequest, Strategy, StrategyDraft, StrategyId, StrategyVersion } from '@drums/protocol';
import { StrategyId as StrategyIdSchema } from '@drums/protocol';
import { ConflictError, InvalidError, NotFoundError } from '../errors.js';
import type { Strategies, StoredStrategy } from '../ports/strategies.js';
import type { BuiltInStrategy } from './builtin/built-in-strategy.js';
import type { BuiltInStrategyRegistry } from './builtin/registry.js';

/** A built-in's version 0 has no save date; this one sorts first. */
const BUILT_IN_SAVED_AT = new Date(0).toISOString();

const draftOf = ({ name, whenToUse, playbook, settings }: StrategyDraft): StrategyDraft => ({ name, whenToUse, playbook, settings });

/** An id from a name: "Lean build!" → "lean-build". `fallback` when nothing of the name is left. */
export const slugOf = (name: string, fallback = 'strategy') =>
  name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
    .replace(/-+$/, '') || fallback;

export type StrategyService = ReturnType<typeof createStrategyService>;

/**
 * Strategies as the rest of drums sees them: built-ins (version 0, from code) merged with what is stored.
 * Settings are validated by the protocol schema before they get here; this enforces what a strategy may be.
 */
export function createStrategyService({ builtIns, store }: { builtIns: BuiltInStrategyRegistry; store: Strategies }) {
  const zero = (builtIn: BuiltInStrategy): StrategyVersion => ({ ...draftOf(builtIn), version: 0, savedAt: BUILT_IN_SAVED_AT });

  const merge = (id: StrategyId, builtIn: BuiltInStrategy | undefined, stored: StoredStrategy | undefined): Strategy => ({
    id,
    builtIn: builtIn !== undefined,
    ...(builtIn?.hidden ? { hidden: true } : {}),
    ...(stored?.deleted ? { deleted: true } : {}),
    current: stored?.current ?? 0,
    versions: [...(builtIn ? [zero(builtIn)] : []), ...(stored?.versions ?? [])],
  });

  const find = async (id: StrategyId): Promise<Strategy> => {
    const builtIn = builtIns.has(id) ? builtIns.get(id) : undefined;
    const stored = await store.get(id);
    if (!builtIn && !stored) throw new NotFoundError(`No strategy ${id}.`);
    return merge(id, builtIn, stored);
  };

  const versionOf = (strategy: Strategy, version: number) => {
    const found = strategy.versions.find((v) => v.version === version);
    if (!found) throw new NotFoundError(`No version ${version} of strategy ${strategy.id}.`);
    return found;
  };

  return {
    /** What Settings and New workspace offer: neither deleted nor hidden. */
    async list(): Promise<Strategy[]> {
      const stored = new Map((await store.list()).map((entry) => [entry.id, entry]));
      const builtIn = builtIns.list().map((entry) => merge(entry.id, entry, stored.get(entry.id)));
      const custom = [...stored.values()].filter((entry) => !builtIns.has(entry.id)).map((entry) => merge(entry.id, undefined, entry));
      return [...builtIn, ...custom].filter((strategy) => !strategy.deleted && !strategy.hidden);
    },
    /** Any strategy, deleted or hidden ones too: workspaces pinned to them still need them. */
    get: find,
    version: async (id: StrategyId, version: number) => versionOf(await find(id), version),
    /** The version new workspaces get. */
    async current(id: StrategyId): Promise<StrategyVersion> {
      const strategy = await find(id);
      return versionOf(strategy, strategy.current);
    },
    async create(request: CreateStrategyRequest, source?: string): Promise<Strategy> {
      const id = request.id ?? slugOf(request.name);
      if (!StrategyIdSchema.safeParse(id).success) throw new InvalidError(`"${id}" can't be a strategy id.`);
      if (builtIns.has(id) || (await store.get(id))) throw new ConflictError(`There is already a strategy ${id}.`);
      await store.save(id, draftOf(request), source);
      return find(id);
    },
    /** A new version, made current. */
    async save(id: StrategyId, draft: StrategyDraft, source?: string): Promise<Strategy> {
      const strategy = await find(id);
      if (strategy.deleted) throw new ConflictError(`Strategy ${id} is deleted.`);
      await store.save(id, draftOf(draft), source);
      return find(id);
    },
    /** Custom strategies only; a built-in can be reset instead. */
    async remove(id: StrategyId): Promise<void> {
      const strategy = await find(id);
      if (strategy.builtIn) throw new ConflictError(`${id} is built in: it can be reset, not deleted.`);
      await store.remove(id);
    },
    /** Built-ins only: back to version 0. */
    async reset(id: StrategyId): Promise<Strategy> {
      const strategy = await find(id);
      if (!strategy.builtIn) throw new ConflictError(`${id} is not built in: there is nothing to reset it to.`);
      await store.reset(id);
      return find(id);
    },
  };
}
