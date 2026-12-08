import type { Strategy } from '@drums/protocol';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import NewWorkspace from './NewWorkspace.vue';

const strategy = (id: string, name: string): Strategy => ({
  id,
  builtIn: true,
  current: 0,
  versions: [{ version: 0, savedAt: '1970-01-01T00:00:00.000Z', name, whenToUse: name, playbook: name, settings: { autonomy: 2, reviews: 'end', taskSize: 'M' } }],
});
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
const suggested: string[] = [];
const fetchMock = vi.fn(async (path: string) => {
  if (path === '/api/projects') return json([]);
  if (path === '/api/strategies') return json([strategy('lean', 'Lean build'), strategy('explore', 'Explore')]);
  if (path.startsWith('/api/strategies/suggest')) {
    suggested.push(decodeURIComponent(path.split('goal=')[1]!));
    return json({ strategy: 'explore' });
  }
  throw new Error(`Unexpected ${path}`);
});

beforeEach(() => {
  setActivePinia(createPinia());
  suggested.length = 0;
  vi.useFakeTimers();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const open = async () => {
  const dialog = mount(NewWorkspace);
  await flushPromises();
  await dialog.get('textarea#goal').setValue('Compare three onboarding ideas');
  await dialog.get('label.orchestrate input').setValue(true);
  await flushPromises();
  return dialog;
};

describe('choosing a strategy for a new workspace', () => {
  it('appears with Orchestrate, and is preselected from the goal once typing stops', async () => {
    const dialog = await open();
    const select = dialog.get('select#strategy');
    expect(select.findAll('option').map((o) => o.text())).toEqual(['Let drums choose', 'Lean build', 'Explore']);
    await vi.advanceTimersByTimeAsync(700);
    await flushPromises();
    expect(suggested).toEqual(['Compare three onboarding ideas']);
    expect((select.element as HTMLSelectElement).value).toBe('explore');
  });

  it('never overwrites a strategy you picked yourself', async () => {
    const dialog = await open();
    await dialog.get('select#strategy').setValue('lean');
    await dialog.get('textarea#goal').setValue('Compare four onboarding ideas');
    await vi.advanceTimersByTimeAsync(700);
    await flushPromises();
    expect(suggested).toEqual([]);
    expect((dialog.get('select#strategy').element as HTMLSelectElement).value).toBe('lean');
  });
});
