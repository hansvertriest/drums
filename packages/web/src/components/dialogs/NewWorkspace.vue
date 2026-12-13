<script setup lang="ts">
import { DEFAULT_STRATEGY, type ProjectList, type Strategy } from '@drums/protocol';
import { computed, onMounted, ref, watch } from 'vue';
import { api } from '../../api/client';
import { useUi } from '../../stores/ui';
import { useWorkspaces } from '../../stores/workspaces';

/**
 * New workspace: a name, and go. No model call: the workspace opens empty, and an orchestrated one takes the
 * first message as its goal. Repos, branch and strategy are optional.
 */
const workspaces = useWorkspaces();
const ui = useUi();
const name = ref('');
const starting = ref(false);
const input = ref<HTMLInputElement>();

const projects = ref<ProjectList>([]);
/** Repo name → the base it starts from, for the repos picked. */
const picked = ref<Record<string, string>>({});
const hasRepos = computed(() => Object.keys(picked.value).length > 0);

/**
 * `drums/<slug of the name>`, like the workspace's folder but without its unique suffix. Only a hint: while it is
 * not typed over, the dialog sends no branch and drums makes it, with `-2`, `-3`, … if another workspace has it.
 */
const branchFor = (text: string) => {
  const slug = text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean).slice(0, 5).join('-');
  return slug ? `drums/${slug}` : '';
};
const branch = ref('');
/** Once the branch is typed in, the name no longer fills it. */
const branchEdited = ref(false);
watch(name, (now) => {
  if (!branchEdited.value) branch.value = branchFor(now);
});
const editBranch = (event: Event) => {
  branchEdited.value = true;
  branch.value = (event.target as HTMLInputElement).value;
};

/** One orchestrator takes the first message as its goal and delegates, instead of agents you add yourself. */
const orchestrate = ref(true);
/** The strategy an orchestrated workspace runs: Lean build unless picked here, or switched later. */
const strategies = ref<Strategy[]>([]);
const strategy = ref(DEFAULT_STRATEGY);
const nameOf = (s: Strategy) => s.versions.find((v) => v.version === s.current)?.name ?? s.id;
/** Those listed, which leaves out hidden and deleted ones. */
const options = computed(() => strategies.value.filter((s) => !s.hidden && !s.deleted).map((s) => ({ id: s.id, name: nameOf(s) })));

const toggle = (repo: string, base: string) => {
  const next = { ...picked.value };
  if (next[repo]) delete next[repo];
  else next[repo] = base;
  picked.value = next;
};

onMounted(() => {
  input.value?.focus();
  void api.projects().then((list) => (projects.value = list)).catch(ui.report);
  void api.strategies().then((list) => (strategies.value = list)).catch(ui.report);
});

const start = async () => {
  const title = name.value.trim();
  if (!title || starting.value) return;
  starting.value = true;
  try {
    const repos = Object.entries(picked.value).map(([repo, base]) => ({ name: repo, base }));
    // A typed branch must be new; the prefilled one is left to drums, which keeps it unique.
    const named = hasRepos.value && branchEdited.value && branch.value.trim() ? { branch: branch.value.trim() } : {};
    const mode = orchestrate.value ? { mode: 'orchestrated' as const, strategy: strategy.value } : {};
    await workspaces.create({ title, repos, ...named, ...mode });
    ui.newWorkspaceOpen = false;
  } catch (error) {
    ui.report(error);
  } finally {
    starting.value = false;
  }
};
</script>

<template>
  <div class="scrim" @click.self="ui.newWorkspaceOpen = false">
    <form class="modal" aria-label="New workspace" @submit.prevent="start" @keydown.esc.prevent="ui.newWorkspaceOpen = false">
      <h3>New workspace</h3>
      <label for="name">Name</label>
      <input id="name" ref="input" v-model="name" placeholder="e.g. Loyalty programme" required />
      <template v-if="projects.length > 0">
        <label>Repos</label>
        <div v-for="project in projects" :key="project.name" class="repo">
          <label class="pick"><input type="checkbox" :checked="!!picked[project.name]" @change="toggle(project.name, project.base)" /> {{ project.name }}</label>
          <select v-if="picked[project.name]" v-model="picked[project.name]" :aria-label="`Base branch of ${project.name}`">
            <option v-for="b in project.branches" :key="b" :value="b">{{ b }}</option>
          </select>
        </div>
      </template>
      <template v-if="hasRepos">
        <label for="branch">Branch</label>
        <input id="branch" :value="branch" placeholder="Leave empty and drums names it" @input="editBranch" />
      </template>
      <label class="pick orchestrate"><input v-model="orchestrate" type="checkbox" /> Orchestrate: one agent takes your first message and delegates the work</label>
      <template v-if="orchestrate">
        <label for="strategy">Strategy</label>
        <select id="strategy" v-model="strategy">
          <option v-for="s in options" :key="s.id" :value="s.id">{{ s.name }}</option>
        </select>
      </template>
      <div class="acts">
        <button type="button" @click="ui.newWorkspaceOpen = false">Cancel</button>
        <button class="primary" type="submit" :disabled="!name.trim() || starting">{{ starting ? 'Starting…' : 'Start' }}</button>
      </div>
    </form>
  </div>
</template>

<style scoped src="./modal.css"></style>
<style scoped>
label {
  margin-top: 12px;
}
.repo {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 34px;
}
.pick {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  font-weight: 400;
}
select,
#name,
#branch {
  height: 32px;
  padding: 0 8px;
  border: 0;
  border-radius: 8px;
  background: var(--bg);
  color: inherit;
  font: inherit;
  font-size: 13px;
}
select {
  margin-left: auto;
}
#name,
#branch {
  width: 100%;
}
</style>
