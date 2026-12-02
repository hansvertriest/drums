<script setup lang="ts">
import type { WorkspaceMetrics } from '@drums/protocol';
import { computed, ref } from 'vue';
import { shortTime } from '../../time';

const props = defineProps<{ series: WorkspaceMetrics['series'] }>();

const HEIGHT = 64;
const BAR = 8;
const GAP = 2;
const RADIUS = 4;

const max = computed(() => Math.max(1, ...props.series.done.map((bucket) => bucket.count)));
const width = computed(() => Math.max(1, props.series.done.length * (BAR + GAP) - GAP));
const hovered = ref<number>();

/** A bar with rounded data-end on top, anchored to the baseline. Zero draws nothing. */
const bar = (i: number, count: number) => {
  const h = (count / max.value) * (HEIGHT - 2);
  if (h <= 0) return '';
  const x = i * (BAR + GAP);
  const r = Math.min(RADIUS, h, BAR / 2);
  const y = HEIGHT - h;
  return `M${x},${HEIGHT} V${y + r} Q${x},${y} ${x + r},${y} H${x + BAR - r} Q${x + BAR},${y} ${x + BAR},${y + r} V${HEIGHT} Z`;
};

const label = (i: number) => {
  const bucket = props.series.done[i];
  return bucket ? `${shortTime(bucket.start)} · ${bucket.count} done` : '';
};
</script>

<template>
  <figure class="bars">
    <figcaption>Tasks done per 10 minutes</figcaption>
    <p v-if="series.done.length === 0" class="none">None done yet.</p>
    <template v-else>
      <p class="tip" aria-hidden="true">{{ hovered === undefined ? ' ' : label(hovered) }}</p>
      <svg :viewBox="`0 0 ${width} ${HEIGHT}`" preserveAspectRatio="none" role="img" :aria-label="`Tasks done per 10 minutes, the last ${series.done.length} buckets`">
        <line x1="0" :x2="width" :y1="HEIGHT - 0.5" :y2="HEIGHT - 0.5" class="baseline" />
        <g v-for="(bucket, i) in series.done" :key="bucket.start" @pointerenter="hovered = i" @pointerleave="hovered = undefined">
          <!-- A hit target the full height of the chart, bigger than the bar. -->
          <rect :x="i * (BAR + GAP) - GAP / 2" y="0" :width="BAR + GAP" :height="HEIGHT" class="hit" />
          <path :d="bar(i, bucket.count)" class="bar" :class="{ on: hovered === i }" />
        </g>
      </svg>
      <table class="visually-hidden">
        <caption>Tasks done per 10 minutes</caption>
        <tr><th>From</th><th>Done</th></tr>
        <tr v-for="bucket in series.done" :key="bucket.start"><td>{{ shortTime(bucket.start) }}</td><td>{{ bucket.count }}</td></tr>
      </table>
    </template>
  </figure>
</template>

<style scoped>
.bars {
  margin: 0;
}
figcaption {
  color: var(--muted);
  font-size: 12px;
}
.tip,
.none {
  margin: 2px 0;
  color: var(--ink);
  font-size: 12px;
}
.none {
  color: var(--muted);
}
svg {
  display: block;
  width: 100%;
  height: 64px;
}
.baseline {
  stroke: var(--line);
  stroke-width: 1;
}
.hit {
  fill: transparent;
}
.bar {
  fill: var(--accent);
  opacity: 0.85;
}
.bar.on {
  opacity: 1;
}
.visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}
</style>
