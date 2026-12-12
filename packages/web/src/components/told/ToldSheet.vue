<script setup lang="ts">
import { BLOCK_CAUTIONS, FIXED_BLOCKS, type AgentId, type ToldKind, type ToldPart, type ToldTurn } from '@drums/protocol';
import { computed, nextTick, ref, watch } from 'vue';
import { api } from '../../api/client';
import { useAgents } from '../../stores/agents';
import { useUi } from '../../stores/ui';
import { useWorkspaces } from '../../stores/workspaces';
import SheetBack from '../layout/SheetBack.vue';
import SheetControls from '../layout/SheetControls.vue';

/**
 * What drums sent an agent, turn by turn, in labelled parts: the system prompt at a session's start,
 * then every message and nudge. Per-turn blocks have a switch that leaves them out of this
 * workspace's next turns; the goal, who it is and its branch can't be left out.
 */
const props = defineProps<{ agent: AgentId }>();

const agents = useAgents();
const ui = useUi();
const workspaces = useWorkspaces();

const turns = ref<ToldTurn[]>([]);
const loaded = ref(false);
const selected = ref<number>();
/** Blocks this workspace leaves out, by id. */
const off = ref(new Set<string>());
/** Switches being saved, by id. */
const saving = ref(new Set<string>());
/** Open parts, by `index:id`: one message can hold several parts with the same id, such as two batched task updates. */
const open = ref(new Set<string>());
const picker = ref<HTMLElement>();

/** The anatomy's tones, so a kind has the same colour here as in Settings. */
const TONE: Record<ToldKind, string> = {
  prompt: 'locked',
  tool: 'locked',
  overview: 'automatic',
  'model-rules': 'automatic',
  nudge: 'automatic',
  wrapper: 'protocol',
  user: 'editable',
  message: 'editable',
};

/** By `seq`, so a turn keeps its label as older ones are dropped. */
const labelled = computed(() => turns.value.map((turn) => ({ turn, label: turn.kind === 'start' ? 'Start' : `Turn ${turn.seq}` })));
const turn = computed(() => turns.value.find((t) => t.seq === selected.value));

const latest = () => turns.value.at(-1)?.seq;

const load = async () => {
  const ws = workspaces.currentId;
  if (!ws) return;
  const agent = props.agent;
  try {
    const [told, switches] = await Promise.all([api.told(ws, agent), api.switches(ws)]);
    if (agent !== props.agent) return;
    const wasLatest = selected.value === undefined || selected.value === latest();
    turns.value = told.turns;
    off.value = new Set(switches.off);
    if (wasLatest || !turns.value.some((t) => t.seq === selected.value)) selected.value = latest();
    loaded.value = true;
    await nextTick();
    picker.value?.querySelector<HTMLElement>('[aria-pressed="true"]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  } catch (cause) {
    ui.report(cause);
  }
};

watch(
  () => props.agent,
  () => {
    turns.value = [];
    loaded.value = false;
    selected.value = undefined;
    open.value = new Set();
    void load();
  },
  { immediate: true },
);
/** A new turn is recorded as the agent starts on it. */
watch(
  () => agents.agents.find((agent) => agent.id === props.agent)?.status,
  () => void load(),
);

const partKey = (index: number, part: ToldPart) => `${index}:${part.id}`;

const toggle = (id: string) => {
  const next = new Set(open.value);
  if (!next.delete(id)) next.add(id);
  open.value = next;
};

const fixed = (part: ToldPart) => FIXED_BLOCKS.includes(part.id);
/** The system prompt is set when a session opens, so only the parts of a later turn have switches. */
const hasSwitch = (part: ToldPart) => turn.value?.kind !== 'start' && (part.switchable === true || fixed(part));

const setSwitch = async (id: string, input: HTMLInputElement) => {
  const ws = workspaces.currentId;
  const on = input.checked;
  if (!ws || saving.value.has(id)) return;
  saving.value = new Set([...saving.value, id]);
  try {
    off.value = new Set((await api.setSwitch(ws, id, on)).off);
  } catch (cause) {
    // The switch shows what the server has.
    input.checked = !on;
    ui.report(cause);
  } finally {
    const next = new Set(saving.value);
    next.delete(id);
    saving.value = next;
  }
};

const tokens = (n: number) => `~${n.toLocaleString('en')} tokens`;
const time = (at: string) => new Date(at).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
</script>

<template>
  <section class="told" aria-label="What it was told">
    <header class="bar">
      <SheetBack />
      <b class="title">What {{ agents.nameOf(agent) || agent }} was told</b>
      <button type="button" class="refresh" aria-label="Refresh" title="Refresh" @click="load">↻</button>
      <SheetControls class="end" />
    </header>
    <div class="content">
      <p v-if="loaded && turns.length === 0" class="empty">Nothing recorded yet.</p>
      <template v-else-if="turn">
        <div ref="picker" class="turns" role="group" aria-label="Turn">
          <button
            v-for="{ turn: t, label } in labelled"
            :key="t.seq"
            type="button"
            :aria-pressed="t.seq === selected"
            :title="`${t.kind} · ${time(t.at)}`"
            :data-turn="t.seq"
            @click="selected = t.seq"
          >
            {{ label }}
          </button>
        </div>
        <p class="lead">
          {{ turn.kind === 'start' ? 'Session start: the system prompt' : turn.kind === 'nudge' ? 'A nudge at the end of a turn' : 'A message' }}
          · {{ time(turn.at) }} · {{ tokens(turn.approxTokens) }} sent
        </p>
        <p v-if="turn.kind !== 'start'" class="caption">Switches apply to this workspace from the next turn.</p>

        <article
          v-for="(part, index) in turn.parts"
          :key="partKey(index, part)"
          class="block"
          :class="[TONE[part.kind], { dim: !part.sent, open: open.has(partKey(index, part)) }]"
          :data-part="part.id"
        >
          <div class="row">
            <button type="button" class="head" :aria-expanded="open.has(partKey(index, part))" @click="toggle(partKey(index, part))">
              <span class="tag" :class="TONE[part.kind]">{{ part.kind }}</span>
              <b>{{ part.title }}</b>
              <span v-if="!part.sent" class="off">off</span>
              <span class="size">{{ tokens(part.approxTokens) }}</span>
            </button>
            <label v-if="hasSwitch(part)" class="switch" :title="fixed(part) ? 'Always sent: drums needs it' : off.has(part.id) ? 'Off from the next turn' : 'Sent'">
              <input
                type="checkbox"
                role="switch"
                :aria-label="`Send ${part.title}`"
                :checked="fixed(part) || !off.has(part.id)"
                :disabled="fixed(part) || saving.has(part.id)"
                @change="setSwitch(part.id, $event.target as HTMLInputElement)"
              />
            </label>
          </div>
          <p v-if="hasSwitch(part) && fixed(part)" class="reason">Always sent: drums needs it.</p>
          <p v-else-if="hasSwitch(part) && BLOCK_CAUTIONS[part.id]" class="reason caution">{{ BLOCK_CAUTIONS[part.id] }}</p>
          <pre v-if="open.has(partKey(index, part))">{{ part.text || '(empty)' }}</pre>
        </article>
      </template>
    </div>
  </section>
</template>

<style scoped src="../shared/prompt-blocks.css"></style>
<style scoped>
.told {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  background: var(--bg);
}
.bar {
  flex: none;
  display: flex;
  align-items: center;
  gap: 8px;
  height: 48px;
  padding: 0 8px 0 14px;
  background: var(--surface);
}
.title {
  overflow: hidden;
  font-size: 13.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.refresh {
  flex: none;
  min-width: 44px;
  min-height: 44px;
  border: 0;
  border-radius: 8px;
  background: none;
  color: var(--muted);
}
.end {
  margin-left: auto;
}
.content {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px;
}
.empty,
.lead,
.caption,
.reason {
  margin: 0;
  color: var(--muted);
  font-size: 12px;
}
.turns {
  flex: none;
  display: flex;
  gap: 6px;
  overflow-x: auto;
  padding-bottom: 2px;
}
.turns button {
  flex: none;
  min-height: 44px;
  padding: 0 12px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--surface);
  color: var(--ink);
  font: inherit;
  font-size: 13px;
}
.turns button[aria-pressed='true'] {
  border-color: var(--accent);
  background: var(--accent-soft);
  color: var(--accent);
}
.row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.head .size {
  margin-left: auto;
}
.off {
  padding: 1px 6px;
  border-radius: 99px;
  background: var(--surface-2);
  color: var(--muted);
  font-size: 11px;
}
.reason {
  margin-top: -6px;
  margin-bottom: 4px;
}
/* The block's own label, 44px tall, around a small switch. */
.switch {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 44px;
  min-height: 44px;
  cursor: pointer;
}
.switch input {
  appearance: none;
  position: relative;
  width: 30px;
  height: 18px;
  margin: 0;
  border-radius: 9px;
  background: var(--line);
  cursor: pointer;
  transition: background 0.15s;
}
.switch input::after {
  content: '';
  position: absolute;
  left: 2px;
  top: 2px;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: var(--surface);
  transition: transform 0.15s;
}
.switch input:checked {
  background: var(--accent);
}
.switch input:checked::after {
  transform: translateX(12px);
}
.switch input:disabled {
  cursor: not-allowed;
  opacity: 0.6;
}
</style>
