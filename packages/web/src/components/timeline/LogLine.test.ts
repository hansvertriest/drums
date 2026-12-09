// @vitest-environment happy-dom
import type { TaskPost } from '@drums/protocol';
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import LogLine from './LogLine.vue';

const done = (text: string): TaskPost =>
  ({ kind: 'task', seq: 1, agent: 'o', at: '2026-01-01T10:00:00.000Z', event: 'done', task: 't22', title: 'Phone', role: 'coder', text }) as TaskPost;

describe('LogLine', () => {
  it('renders a task result as markdown, clamped on the spine', () => {
    const wrapper = mount(LogLine, { props: { post: done('## Result\n\n**All** fixed:\n\n- one\n- two') } });
    const detail = wrapper.get('.detail');
    expect(detail.classes()).toContain('clamped');
    expect(detail.find('b').text()).toBe('All');
    expect(detail.findAll('li')).toHaveLength(2);
    expect(detail.text()).not.toContain('**');
    expect(wrapper.get('.text').text()).toBe('t22 done · Phone (coder)');
  });

  it('shows no result for a delegation', () => {
    const wrapper = mount(LogLine, { props: { post: { ...done('x'), event: 'delegated' } as TaskPost } });
    expect(wrapper.find('.detail').exists()).toBe(false);
  });
});
