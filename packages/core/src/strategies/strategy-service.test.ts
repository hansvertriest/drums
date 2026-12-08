import type { StrategyDraft } from '@drums/protocol';
import { describe, expect, it } from 'vitest';
import { ConflictError, NotFoundError } from '../errors.js';
import { createMemoryStrategies } from '../testing/memory-strategies.js';
import type { BuiltInStrategy } from './builtin/built-in-strategy.js';
import { createBuiltInStrategyRegistry } from './builtin/registry.js';
import { createStrategyService, slugOf } from './strategy-service.js';

const draft = (name: string, over: Partial<StrategyDraft> = {}): StrategyDraft => ({
  name,
  whenToUse: `When ${name} fits`,
  playbook: `Play ${name}`,
  settings: { autonomy: 3, reviews: 'end', taskSize: 'S' },
  ...over,
});

const builtIn: BuiltInStrategy = { id: 'lean', ...draft('Lean') };
const hidden: BuiltInStrategy = { id: 'old', ...draft('Old'), hidden: true };

const setup = () => createStrategyService({ builtIns: createBuiltInStrategyRegistry([builtIn, hidden]), store: createMemoryStrategies() });

describe('the strategy service', () => {
  it('lists built-ins at version 0, without hidden ones', async () => {
    const strategies = setup();
    const list = await strategies.list();
    expect(list.map((s) => [s.id, s.builtIn, s.current, s.versions.map((v) => v.version)])).toEqual([['lean', true, 0, [0]]]);
    expect((await strategies.get('old')).hidden).toBe(true);
  });

  it('creates a strategy with an id from its name, and saves new versions of it', async () => {
    const strategies = setup();
    const created = await strategies.create(draft('Careful review!'));
    expect(created).toMatchObject({ id: 'careful-review', builtIn: false, current: 1 });
    const saved = await strategies.save('careful-review', draft('Careful review', { playbook: 'Better' }));
    expect(saved.current).toBe(2);
    expect((await strategies.current('careful-review')).playbook).toBe('Better');
    expect((await strategies.version('careful-review', 1)).playbook).toBe('Play Careful review!');
    await expect(strategies.create(draft('Careful review!'))).rejects.toThrow(ConflictError);
    await expect(strategies.create({ ...draft('x'), id: 'lean' })).rejects.toThrow(ConflictError);
  });

  it('deletes a custom strategy from lists but keeps its versions readable', async () => {
    const strategies = setup();
    await strategies.create(draft('Mine'));
    await strategies.remove('mine');
    expect((await strategies.list()).map((s) => s.id)).toEqual(['lean']);
    expect(await strategies.get('mine')).toMatchObject({ deleted: true });
    expect((await strategies.version('mine', 1)).name).toBe('Mine');
    await expect(strategies.save('mine', draft('Mine'))).rejects.toThrow(/deleted/);
  });

  it('resets a built-in to version 0, keeping its saved versions, and never deletes it', async () => {
    const strategies = setup();
    await strategies.save('lean', draft('Lean', { playbook: 'Leaner' }));
    expect((await strategies.current('lean')).playbook).toBe('Leaner');
    const reset = await strategies.reset('lean');
    expect(reset.current).toBe(0);
    expect(reset.versions.map((v) => v.version)).toEqual([0, 1]);
    await expect(strategies.remove('lean')).rejects.toThrow(/reset, not deleted/);
  });

  it('refuses to reset a custom strategy, and says so for one that does not exist', async () => {
    const strategies = setup();
    await strategies.create(draft('Mine'));
    await expect(strategies.reset('mine')).rejects.toThrow(ConflictError);
    await expect(strategies.get('nope')).rejects.toThrow(NotFoundError);
    await expect(strategies.version('lean', 4)).rejects.toThrow(NotFoundError);
  });

  it('makes ids from names', () => {
    expect(slugOf('Deep technical')).toBe('deep-technical');
    expect(slugOf('Ça va — vite')).toBe('ca-va-vite');
    expect(slugOf('!!!')).toBe('strategy');
  });
});
