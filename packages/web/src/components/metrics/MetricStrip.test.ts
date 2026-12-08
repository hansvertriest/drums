import type { WorkspaceMetrics } from '@drums/protocol';
import { mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it } from 'vitest';
import { useMetrics } from '../../stores/metrics';
import { useOrchestration } from '../../stores/orchestration';
import MetricStrip from './MetricStrip.vue';

const usage = (costUsd: number, tokens: number) => ({ costUsd, inputTokens: tokens, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, turns: 2 });

const fixture: WorkspaceMetrics = {
  at: '2026-01-01T12:00:00.000Z',
  tasks: { total: 8, queued: 1, running: 2, waiting: 0, done: 5, failed: 0, cancelled: 0 },
  throughputPerHour: 2.5,
  avgCycleMs: 600_000,
  waitingOnYouMs: 90_000,
  usage: usage(3.25, 382_400),
  series: { bucketMs: 600_000, done: [{ start: '2026-01-01T11:40:00.000Z', count: 2 }, { start: '2026-01-01T11:50:00.000Z', count: 0 }, { start: '2026-01-01T12:00:00.000Z', count: 3 }] },
  byRole: [
    { role: 'coder', tasksDone: 3, tasksTotal: 4, avgCycleMs: 900_000, usage: usage(2, 300_000) },
    { role: 'orchestrator', tasksDone: 0, tasksTotal: 0, usage: usage(1.25, 82_400) },
  ],
  byAgent: [],
  byTask: [],
  reworkCount: 0,
};

const setup = (mode: 'peer' | 'orchestrated') => {
  useMetrics().metrics = fixture;
  useOrchestration().load('w1', { mode });
  return mount(MetricStrip, { attachTo: document.body });
};

beforeEach(() => setActivePinia(createPinia()));

describe('the metric strip', () => {
  it('shows the server figures, formatted only', () => {
    const strip = setup('orchestrated');
    expect(strip.findAll('.figure').map((f) => f.text())).toEqual(['5/8 done', '2.5/h', '10m cycle', '2m on you', '382k tok']);
    strip.unmount();
  });

  it('shows only tokens and time on you in a peer workspace', () => {
    const strip = setup('peer');
    expect(strip.findAll('.figure').map((f) => f.text())).toEqual(['382k tok', '2m on you']);
    strip.unmount();
  });

  it('opens the detail: bars per bucket and a table per role with the total cost', async () => {
    const strip = setup('orchestrated');
    await strip.get('button.figures').trigger('click');
    expect(strip.findAll('path.bar').filter((bar) => bar.attributes('d') !== '')).toHaveLength(2);
    const rows = strip.findAll('.popover tbody tr').map((row) => row.findAll('td').map((cell) => cell.text()));
    expect(rows).toEqual([
      ['coder', '3/4', '15m', '300k', '$2.00'],
      ['orchestrator', '0/0', '–', '82k', '$1.25'],
    ]);
    expect(strip.get('.total').text()).toContain('Total $3.25');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await strip.vm.$nextTick();
    expect(strip.find('.popover').exists()).toBe(false);
    strip.unmount();
  });

  it('shows nothing before the first fetch', () => {
    useOrchestration().load('w1', {});
    expect(mount(MetricStrip).html()).toBe('<!--v-if-->');
  });
});
