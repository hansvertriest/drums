<script setup lang="ts">
import { computed, ref } from 'vue';
import { useArtifacts } from '../../stores/artifacts';
import { useMap } from '../../stores/map';
import { useOrchestration } from '../../stores/orchestration';
import { useSheet } from '../../stores/sheet';
import { useUi } from '../../stores/ui';
import MetricStrip from '../metrics/MetricStrip.vue';
import AutonomyControl from '../orchestration/AutonomyControl.vue';
import BudgetMeter from '../orchestration/BudgetMeter.vue';
import ResponsivePanel from '../shared/ResponsivePanel.vue';

/**
 * ⋯ on phones (spec §2): what the desktop header has as pills — autonomy, metrics, the branch
 * map, all artifacts and the steps — in one bottom sheet.
 */
const artifacts = useArtifacts();
const map = useMap();
const orchestration = useOrchestration();
const sheet = useSheet();
const ui = useUi();
const open = ref(false);

const additions = computed(() => map.repos.reduce((total, repo) => total + repo.additions, 0));
const deletions = computed(() => map.repos.reduce((total, repo) => total + repo.deletions, 0));
const listed = computed(() => artifacts.shown.filter((artifact) => artifact.renderer !== 'branch-map').length);

const go = (action: () => void) => {
  open.value = false;
  action();
};
</script>

<template>
  <button type="button" class="icon-button more" data-more-trigger aria-label="More" title="More" :aria-expanded="open" @click="open = !open">⋯</button>
  <ResponsivePanel v-if="open" label="More" dismiss-trigger="[data-more-trigger]" @close="open = false">
    <div class="more-sheet">
      <template v-if="orchestration.orchestrated">
        <h4>Autonomy</h4>
        <BudgetMeter />
        <AutonomyControl />
      </template>
      <h4>Metrics</h4>
      <MetricStrip />
      <nav class="rows">
        <button v-if="map.repos.length > 0" type="button" class="row" @click="go(sheet.openMap)">
          <span aria-hidden="true">⎇</span> Branch map <small><span class="add">+{{ additions }}</span> <span class="del">−{{ deletions }}</span></small>
        </button>
        <button type="button" class="row" @click="go(sheet.openAll)"><span aria-hidden="true">▤</span> All artifacts <small>{{ listed }}</small></button>
        <button type="button" class="row" :aria-pressed="ui.showSteps" @click="ui.showSteps = !ui.showSteps">
          <span aria-hidden="true">☰</span> {{ ui.showSteps ? 'Hide steps' : 'Show steps' }}
        </button>
        <button type="button" class="row" @click="go(() => (ui.detailsOpen = true))"><span aria-hidden="true">ⓘ</span> Workspace details</button>
      </nav>
    </div>
  </ResponsivePanel>
</template>

<style scoped>
.more {
  font-size: 18px;
}
.more-sheet {
  display: grid;
  gap: 8px;
}
h4 {
  margin: 4px 0 0;
  color: var(--muted);
  font-size: 11.5px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
}
.rows {
  display: grid;
  margin-top: 6px;
  border-top: 1px solid var(--line);
}
.row {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 44px;
  padding: 0 4px;
  border: 0;
  border-bottom: 1px solid var(--line);
  background: none;
  text-align: left;
  font-size: 14px;
}
.row small {
  margin-left: auto;
  color: var(--muted);
  font: 12px var(--mono);
}
.add {
  color: var(--add);
}
.del {
  color: var(--del);
}
</style>
