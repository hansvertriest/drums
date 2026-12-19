import { describe, expect, it } from 'vitest';
import { createModePreference } from './voice-mode-preference';

const memory = () => {
  const items = new Map<string, string>();
  return { getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => void items.set(key, value), items };
};

describe('the voice mode preference', () => {
  it('reads hands-free when nothing or something unknown is stored', () => {
    const storage = memory();
    const preference = createModePreference(() => storage);
    expect(preference.read()).toBe('hands-free');
    storage.items.set('drums.voice.mode', 'shouting');
    expect(preference.read()).toBe('hands-free');
  });

  it('remembers the mode written', () => {
    const storage = memory();
    createModePreference(() => storage).write('push-to-talk');
    expect(createModePreference(() => storage).read()).toBe('push-to-talk');
  });

  it('survives a storage that throws', () => {
    const broken = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    };
    const preference = createModePreference(() => broken);
    expect(() => preference.write('push-to-talk')).not.toThrow();
    expect(preference.read()).toBe('hands-free');
  });
});
