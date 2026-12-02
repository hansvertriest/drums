import { DomainEvent } from '@drums/protocol';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it } from 'vitest';
import { liveModules } from './modules';

beforeEach(() => setActivePinia(createPinia()));

describe('live modules', () => {
  it('handle every event core can send', () => {
    const types = DomainEvent.options.map((option) => option.shape.type.value);
    const handled = new Set(liveModules.flatMap((create) => Object.keys(create().handlers)));
    expect(types.filter((type) => !handled.has(type))).toEqual([]);
  });

  it('handle nothing that is not an event', () => {
    const types = new Set<string>(DomainEvent.options.map((option) => option.shape.type.value));
    const handled = liveModules.flatMap((create) => Object.keys(create().handlers));
    expect(handled.filter((type) => !types.has(type))).toEqual([]);
  });
});
