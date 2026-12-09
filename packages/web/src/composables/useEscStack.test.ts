// @vitest-environment happy-dom
import type { Artifact } from '@drums/protocol';
import { mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it } from 'vitest';
import { defineComponent, h, nextTick } from 'vue';
import RecipientMenu from '../components/shared/RecipientMenu.vue';
import { useArtifacts } from '../stores/artifacts';
import { useAgents } from '../stores/agents';
import { useMap } from '../stores/map';
import { useOrchestration } from '../stores/orchestration';
import { useTasks } from '../stores/tasks';
import { useSheet } from '../stores/sheet';
import { isTyping, useEscStack } from './useEscStack';

const artifact = (id: string, renderer = 'html'): Artifact => ({
  id,
  title: id,
  kind: renderer,
  renderer,
  createdAt: '2026-01-01T10:00:00.000Z',
  versions: [{ version: 1, by: 'x', note: '', at: '2026-01-01T10:00:00.000Z' }],
});

const Host = defineComponent({
  setup() {
    useEscStack();
    return () => h('div', [h('input', { id: 'field' }), h('button', { id: 'button' })]);
  },
});

const press = (key: string, target: EventTarget = window) => {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event;
};

let sheet: ReturnType<typeof useSheet>;
let artifacts: ReturnType<typeof useArtifacts>;

beforeEach(() => {
  setActivePinia(createPinia());
  artifacts = useArtifacts();
  artifacts.load([artifact('a1'), artifact('a2'), artifact('map', 'branch-map')]);
  useMap().repos = [{ name: 'app', additions: 3, deletions: 1, pendingComments: 0 } as never];
  sheet = useSheet();
});

describe('the sheet stack', () => {
  it('goes back from the map to the artifact you had open, then to the timeline', () => {
    sheet.openArtifact('a1');
    sheet.openMap();
    expect(sheet.top).toEqual({ kind: 'map' });
    expect(artifacts.currentId).toBeUndefined();
    sheet.back();
    expect(artifacts.currentId).toBe('a1');
    sheet.back();
    expect(sheet.isOpen).toBe(false);
    expect(sheet.back()).toBe(false);
  });

  it('swaps one artifact for another instead of stacking them, but keeps the list below', () => {
    sheet.openAll();
    sheet.openArtifact('a1');
    sheet.openArtifact('a2');
    expect(sheet.layers).toEqual([{ kind: 'all' }, { kind: 'artifact', id: 'a2' }]);
  });

  it('opens the map for the branch-map artifact, and remembers that the map has started', () => {
    sheet.openArtifact('map');
    expect(sheet.top).toEqual({ kind: 'map' });
    sheet.toggleMap();
    expect(sheet.isOpen).toBe(false);
    expect(sheet.mapStarted).toBe(true);
  });

  it('follows the artifact store: what it opens goes on top, what it closes comes off', () => {
    artifacts.open('a1');
    expect(sheet.top).toEqual({ kind: 'artifact', id: 'a1' });
    sheet.expanded = true;
    artifacts.close();
    expect(sheet.isOpen).toBe(false);
    expect(sheet.expanded).toBe(false);
  });
});

describe('useEscStack', () => {
  it('takes one step back per Esc, whatever has focus', () => {
    const wrapper = mount(Host, { attachTo: document.body });
    sheet.openArtifact('a1');
    sheet.openMap();
    expect(press('Escape', document.getElementById('field')!).defaultPrevented).toBe(true);
    expect(sheet.top).toEqual({ kind: 'artifact', id: 'a1' });
    press('Escape');
    expect(sheet.isOpen).toBe(false);
    expect(press('Escape').defaultPrevented).toBe(false);
    wrapper.unmount();
  });

  it('leaves an Esc that closed a popover alone', () => {
    const wrapper = mount(Host, { attachTo: document.body });
    sheet.openArtifact('a1');
    const closePopover = (event: KeyboardEvent) => event.preventDefault();
    document.addEventListener('keydown', closePopover);
    press('Escape', document.body);
    document.removeEventListener('keydown', closePopover);
    expect(sheet.top).toEqual({ kind: 'artifact', id: 'a1' });
    wrapper.unmount();
  });

  it('still steps back with a closed menu mounted, and lets an open one take the Esc first', async () => {
    const WithMenu = defineComponent({
      setup() {
        useEscStack();
        return () => h('div', [h(RecipientMenu, { to: undefined })]);
      },
    });
    const wrapper = mount(WithMenu, { attachTo: document.body });
    sheet.openArtifact('a1');
    sheet.openMap();
    press('Escape', document.body);
    expect(sheet.top).toEqual({ kind: 'artifact', id: 'a1' });

    await wrapper.get('.recipient-chip').trigger('click');
    expect(wrapper.find('.menu').exists()).toBe(true);
    press('Escape', document.body);
    await nextTick();
    expect(wrapper.find('.menu').exists()).toBe(false);
    expect(sheet.top).toEqual({ kind: 'artifact', id: 'a1' });

    press('Escape', document.body);
    expect(sheet.isOpen).toBe(false);
    wrapper.unmount();
  });

  it('closes an open task node after the sheet, as its last step', () => {
    useOrchestration().load('w1', { mode: 'orchestrated' });
    useAgents().load([
      { id: 'o', role: 'orchestrator', name: 'Orchestrator', status: 'idle' },
      { id: 'd', role: 'designer', name: 'Designer', status: 'running', task: 't1' },
    ]);
    const tasks = useTasks();
    tasks.load([{ id: 't1', by: 'o', title: 'Design', role: 'designer', instruction: 'x', status: 'running', agent: 'd', createdAt: '2026-01-01T10:00:00.000Z' }]);
    tasks.selectedId = 't1';
    const wrapper = mount(Host, { attachTo: document.body });
    sheet.openArtifact('a1');
    press('Escape');
    expect(sheet.isOpen).toBe(false);
    expect(tasks.selectedId).toBe('t1');
    expect(press('Escape').defaultPrevented).toBe(true);
    expect(tasks.selectedId).toBeUndefined();
    expect(press('Escape').defaultPrevented).toBe(false);
    wrapper.unmount();
  });

  it('toggles the map on m, but not while typing', () => {
    const wrapper = mount(Host, { attachTo: document.body });
    press('m', document.getElementById('field')!);
    expect(sheet.isOpen).toBe(false);
    press('m', document.getElementById('button')!);
    expect(sheet.top).toEqual({ kind: 'map' });
    press('m');
    expect(sheet.isOpen).toBe(false);
    wrapper.unmount();
  });

  it('has no map to toggle without repos', () => {
    useMap().repos = [];
    const wrapper = mount(Host, { attachTo: document.body });
    press('m');
    expect(sheet.isOpen).toBe(false);
    wrapper.unmount();
  });
});

describe('isTyping', () => {
  it('knows fields from the rest', () => {
    expect(isTyping(document.createElement('textarea'))).toBe(true);
    expect(isTyping(document.createElement('select'))).toBe(true);
    expect(isTyping(document.createElement('button'))).toBe(false);
    expect(isTyping(null)).toBe(false);
  });
});
