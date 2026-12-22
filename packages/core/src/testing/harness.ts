import { createTurnCheckRegistry } from '../agents/turn-checks/registry.js';
import { createArtifactKindRegistry } from '../artifacts/registry.js';
import { createEventBus } from '../events/event-bus.js';
import type { Clock } from '../ports/clock.js';
import type { Ids } from '../ports/ids.js';
import type { RolePick, RolePickRequest } from '../ports/role-picker.js';
import { createRoleRegistry } from '../roles/registry.js';
import { createServices } from '../services.js';
import { createToolRegistry } from '../tools/registry.js';
import { createFakeBackend } from './fake-backend.js';
import { createFakeCode } from './fake-code.js';
import { createFakeClaudeCli, createFakeTerminals } from './fake-terminals.js';
import { createFakeTimers } from './fake-timers.js';
import { createMemoryRolePrompts } from './memory-role-prompts.js';
import { createMemoryStore } from './memory-store.js';
import { createMemoryFolders, createMemorySessionStore } from './memory-sessions.js';
import { createMemoryCustomRoles } from './memory-custom-roles.js';
import { createMemoryStrategies } from './memory-strategies.js';

/** All of core against in-memory fakes, with the real registries. */
export function createHarness() {
  const store = createMemoryStore();
  const backend = createFakeBackend();
  const events = createEventBus();
  const seen: Array<Parameters<Parameters<typeof events.onAny>[0]>[0]> = [];
  events.onAny((event) => seen.push(event));
  let tick = 0;
  let counter = 0;
  /** What was put off with `clock.after`. A test calls `timers.fire()` to let the time pass. */
  const timers = {
    pending: new Set<() => void>(),
    delays: new Map<() => void, number>(),
    /** How many are put off by exactly `ms`: other services' timers (like the metrics debounce) don't count. */
    of: (ms: number) => [...timers.pending].filter((fn) => timers.delays.get(fn) === ms).length,
    fire() {
      const due = [...timers.pending];
      timers.pending.clear();
      timers.delays.clear();
      for (const run of due) run();
    },
  };
  const clock: Clock = {
    now: () => new Date(Date.UTC(2026, 0, 1, 0, 0, tick++)),
    after(ms, fn) {
      timers.pending.add(fn);
      timers.delays.set(fn, ms);
      return () => {
        timers.pending.delete(fn);
        timers.delays.delete(fn);
      };
    },
  };
  const ids: Ids = { next: () => `id${++counter}` };
  /** What the role picker answers, and what it was asked. By default what a code workspace needs, and nothing elsewhere. */
  const picker = {
    answer: (request: RolePickRequest): Promise<RolePick[]> =>
      Promise.resolve(request.hasRepos ? [{ role: request.candidates.find((c) => c.id === 'coder')?.id ?? 'coder', instruction: request.goal }] : []),
    asked: [] as RolePickRequest[],
    title: undefined as string | undefined,
    async pick(request: RolePickRequest) {
      picker.asked.push(request);
      return { picks: await picker.answer(request), title: picker.title };
    },
  };
  const code = createFakeCode();
  const rolePrompts = createMemoryRolePrompts();
  const customRoles = createMemoryCustomRoles();
  /** Wall-clock moments, such as a usage limit's reset: `wallClock.advanceTo(date)` lets them come. */
  const wallClock = createFakeTimers();
  const sessionStore = createMemorySessionStore();
  const folders = createMemoryFolders();
  const terminals = createFakeTerminals();
  const claudeCli = createFakeClaudeCli();
  const services = createServices({
    store,
    backend,
    events,
    clock,
    ids,
    roles: createRoleRegistry(),
    tools: createToolRegistry(),
    artifactKinds: createArtifactKindRegistry(),
    turnChecks: createTurnCheckRegistry(),
    rolePicker: picker,
    timers: wallClock,
    strategies: createMemoryStrategies(),
    rolePrompts,
    customRoles,
    git: code.git,
    dependencies: code.dependencies,
    projects: code.projects,
    codeReview: code.codeReview,
    designFiles: code.designFiles,
    viewerUrl: (workspace, repo) => `http://drums/map/${workspace}/${repo}/`,
    firstRole: 'scoper',
    sessionGraceMs: 60_000,
    sessionStore,
    folders,
    terminals,
    claudeCli,
  });
  return { store, sessionStore, folders, terminals, claudeCli, backend, events, seen, services, picker, code, timers, rolePrompts, customRoles, wallClock };
}

/** Lets the agent service's event loop catch up with what a test emitted. */
export const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
};
