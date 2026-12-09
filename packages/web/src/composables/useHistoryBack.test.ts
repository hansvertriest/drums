// @vitest-environment happy-dom
import type { Artifact } from '@drums/protocol';
import { mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h } from 'vue';
import { useArtifacts } from '../stores/artifacts';
import { useSheet } from '../stores/sheet';
import { useWorkspaces } from '../stores/workspaces';
import { useHistoryBack } from './useHistoryBack';

const artifact = (id: string): Artifact => ({
  id,
  title: id,
  kind: 'html',
  renderer: 'html',
  createdAt: '2026-01-01T10:00:00.000Z',
  versions: [{ version: 1, by: 'x', note: '', at: '2026-01-01T10:00:00.000Z' }],
});

const Host = defineComponent({
  setup() {
    useHistoryBack();
    return () => h('div');
  },
});

let push: ReturnType<typeof vi.spyOn>;
let go: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  setActivePinia(createPinia());
  useArtifacts().load([artifact('a1'), artifact('a2')]);
  push = vi.spyOn(history, 'pushState');
  go = vi.spyOn(history, 'go').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe('useHistoryBack', () => {
  it('pushes the first step into a workspace that loaded after it mounted', () => {
    const wrapper = mount(Host);
    const workspaces = useWorkspaces();
    const sheet = useSheet();
    workspaces.currentId = 'w1';
    sheet.openArtifact('a1');
    expect(push).toHaveBeenCalledTimes(1);
    sheet.back();
    expect(go).toHaveBeenCalledWith(-1);
    wrapper.unmount();
  });

  it('takes no entries back for what a workspace switch closes', () => {
    const wrapper = mount(Host);
    const workspaces = useWorkspaces();
    const sheet = useSheet();
    workspaces.currentId = 'w1';
    sheet.openArtifact('a1');
    workspaces.currentId = 'w2';
    sheet.close();
    expect(go).not.toHaveBeenCalled();
    sheet.openArtifact('a2');
    expect(push).toHaveBeenCalledTimes(2);
    wrapper.unmount();
  });
});
