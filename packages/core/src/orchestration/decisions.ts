import type { AgentId, Decision, TaskId, WorkspaceId } from '@drums/protocol';
import type { EventBus } from '../events/event-bus.js';
import type { Clock } from '../ports/clock.js';
import type { DecisionStore } from '../ports/store.js';
import type { PostService } from '../posts/post-service.js';

export interface DecideRequest {
  decision: string;
  reason: string;
  task?: TaskId | undefined;
}

/** The orchestrator's decision log: stored, announced, and a line in its thread. */
export function createDecisions({ store, events, posts, clock }: { store: DecisionStore; events: EventBus; posts: Pick<PostService, 'add'>; clock: Clock }) {
  return {
    async decide(workspace: WorkspaceId, agent: AgentId, { decision, reason, task }: DecideRequest): Promise<Decision> {
      const logged = await store.appendDecision(workspace, { agent, at: clock.now().toISOString(), decision, reason, ...(task ? { task } : {}) });
      events.emit({ type: 'decision.added', workspace, decision: logged });
      await posts.add(workspace, agent, { kind: 'decision', decision, reason, ...(task ? { task } : {}) });
      return logged;
    },
    list: (workspace: WorkspaceId) => store.listDecisions(workspace),
  };
}

export type Decisions = ReturnType<typeof createDecisions>;
