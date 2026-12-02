import type { AgentId, AgentStatus, WorkspaceId, WorkspaceMetrics } from '@drums/protocol';
import { NotFoundError } from '../errors.js';
import type { EventBus, Unsubscribe } from '../events/event-bus.js';
import type { Clock } from '../ports/clock.js';
import type { StatusStore, TaskStore, TurnStore, WorkspaceStore } from '../ports/store.js';
import { computeMetrics } from './metrics.js';

/** How often `metrics.changed` may go out per workspace while things change. */
export const METRICS_EVERY_MS = 1000;

export interface TrackingDeps {
  store: TurnStore & TaskStore & StatusStore & Pick<WorkspaceStore, 'getWorkspace'>;
  events: EventBus;
  clock: Clock;
}

export type TrackingService = ReturnType<typeof createTrackingService>;

/**
 * Watches the event bus and keeps what the metrics need: status marks for time waiting on you, while turns
 * and tasks are recorded by their own services. It never calls an agent, and the web never computes a figure.
 */
export function createTrackingService({ store, events, clock }: TrackingDeps) {
  const pending = new Map<WorkspaceId, () => void>();

  /** At most one `metrics.changed` per workspace per second, however much happens. */
  const changed = (workspace: WorkspaceId) => {
    if (pending.has(workspace)) return;
    pending.set(
      workspace,
      clock.after(METRICS_EVERY_MS, () => {
        pending.delete(workspace);
        events.emit({ type: 'metrics.changed', workspace });
      }),
    );
  };

  /** Marks are bookkeeping: a failure to write one costs some accuracy, never the agent's work. */
  const mark = (workspace: WorkspaceId, agent: AgentId, status: AgentStatus) =>
    void store
      .appendStatusMark(workspace, { agent, status, at: clock.now().toISOString() })
      .then(() => changed(workspace))
      .catch(() => changed(workspace));

  const subscriptions: Unsubscribe[] = [
    events.on('agent.added', (event) => mark(event.workspace, event.agent.id, event.agent.status)),
    events.on('agent.status', (event) => mark(event.workspace, event.agent, event.status)),
    events.on('agent.turn', (event) => changed(event.workspace)),
    events.on('task.changed', (event) => changed(event.workspace)),
  ];

  return {
    async metrics(workspace: WorkspaceId): Promise<WorkspaceMetrics> {
      if (!(await store.getWorkspace(workspace))) throw new NotFoundError(`No workspace ${workspace}.`);
      const [turns, tasks, marks] = await Promise.all([store.listTurns(workspace), store.listTasks(workspace), store.listStatusMarks(workspace)]);
      return computeMetrics({ turns, tasks, marks, now: clock.now() });
    },
    close() {
      for (const unsubscribe of subscriptions) unsubscribe();
      for (const cancel of pending.values()) cancel();
      pending.clear();
    },
  };
}
