/**
 * @mechanic tracking
 * @responsibility Record what the metrics need and compute a workspace's metrics and retrospective from it.
 * @hides How waiting time, throughput and cost are computed from turns, tasks and status marks.
 * @interface events in; `metrics` and `retrospective` per workspace out, and `metrics.changed` events.
 * @dependsOn event-bus, post, task, workspace
 */
import type { AgentId, AgentStatus, Autonomy, Retrospective, WorkspaceId, WorkspaceMetrics } from '@drums/protocol';
import { ConflictError, NotFoundError } from '../errors.js';
import type { EventBus, Unsubscribe } from '../events/event-bus.js';
import type { Clock } from '../ports/clock.js';
import type { PostStore, StatusStore, TaskStore, TurnStore, WorkspaceStore } from '../ports/store.js';
import { computeMetrics } from './metrics.js';
import { computeRetrospective } from './retrospective.js';

/** How often `metrics.changed` may go out per workspace while things change. */
export const METRICS_EVERY_MS = 1000;

export interface TrackingDeps {
  store: TurnStore & TaskStore & StatusStore & Pick<WorkspaceStore, 'getWorkspace'> & Pick<PostStore, 'listPosts'>;
  /** The autonomy level in force for a workspace, from orchestration's effective settings. Supplied lazily. */
  autonomyOf?: (workspace: WorkspaceId) => Promise<Autonomy>;
  events: EventBus;
  clock: Clock;
}

export type TrackingService = ReturnType<typeof createTrackingService>;

/**
 * Watches the event bus and keeps what the metrics need: status marks for time waiting on you, while turns
 * and tasks are recorded by their own services. It never calls an agent, and the web never computes a figure.
 */
export function createTrackingService({ store, events, clock, autonomyOf = async () => 2 }: TrackingDeps) {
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
    /** Everything a retrospective needs. Orchestrated workspaces only: a peer workspace has no plan or tasks to look back on. */
    async retrospective(workspace: WorkspaceId): Promise<Retrospective> {
      const found = await store.getWorkspace(workspace);
      if (!found) throw new NotFoundError(`No workspace ${workspace}.`);
      if (found.mode !== 'orchestrated') throw new ConflictError('Only an orchestrated workspace has a retrospective.');
      const [turns, tasks, marks, posts, autonomy] = await Promise.all([store.listTurns(workspace), store.listTasks(workspace), store.listStatusMarks(workspace), store.listPosts(workspace), autonomyOf(workspace)]);
      const metrics = computeMetrics({ turns, tasks, marks, now: clock.now() });
      return computeRetrospective({ workspace: found, tasks, posts, metrics, autonomy });
    },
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
