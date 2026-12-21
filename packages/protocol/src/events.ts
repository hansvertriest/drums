import { z } from 'zod';
import { Agent, AgentStatus } from './agent.js';
import { AnswerSet, Artifact } from './artifact.js';
import { AgentId, ArtifactId, RepoName, VersionNumber, WorkspaceId } from './ids.js';
import { PermissionRequest } from './permission.js';
import { Post, Step } from './post.js';
import { Decision } from './decision.js';
import { HeldMessage } from './held.js';
import { Task } from './task.js';
import { TurnRecord } from './usage.js';
import { OneOffSession, OneOffSessionId, SessionLogEntry } from './one-off-session.js';
import { ShelfEntry } from './review-shelf.js';

export const AgentAddedEvent = z.object({
  type: z.literal('agent.added'),
  workspace: WorkspaceId,
  agent: Agent,
});
export type AgentAddedEvent = z.infer<typeof AgentAddedEvent>;

export const AgentStatusEvent = z.object({
  type: z.literal('agent.status'),
  workspace: WorkspaceId,
  agent: AgentId,
  status: AgentStatus,
});
export type AgentStatusEvent = z.infer<typeof AgentStatusEvent>;

export const AgentClosedEvent = z.object({
  type: z.literal('agent.closed'),
  workspace: WorkspaceId,
  agent: AgentId,
});
export type AgentClosedEvent = z.infer<typeof AgentClosedEvent>;

/** A finished task's agent, open again for follow-up questions: it resumes its session with the next message. */
export const AgentReopenedEvent = z.object({
  type: z.literal('agent.reopened'),
  workspace: WorkspaceId,
  agent: Agent,
});
export type AgentReopenedEvent = z.infer<typeof AgentReopenedEvent>;

export const AgentStepEvent = z.object({
  type: z.literal('agent.step'),
  workspace: WorkspaceId,
  step: Step,
});
export type AgentStepEvent = z.infer<typeof AgentStepEvent>;

/** An agent's turn ended, however it ended, with what it cost. */
export const AgentTurnEvent = z.object({
  type: z.literal('agent.turn'),
  workspace: WorkspaceId,
  turn: TurnRecord,
});
export type AgentTurnEvent = z.infer<typeof AgentTurnEvent>;

/** A task was created or changed. Carries the whole task. */
export const TaskChangedEvent = z.object({
  type: z.literal('task.changed'),
  workspace: WorkspaceId,
  task: Task,
});
export type TaskChangedEvent = z.infer<typeof TaskChangedEvent>;

/** The workspace's metrics changed: fetch them again. Content-free, and at most once a second. */
export const MetricsChangedEvent = z.object({
  type: z.literal('metrics.changed'),
  workspace: WorkspaceId,
});
export type MetricsChangedEvent = z.infer<typeof MetricsChangedEvent>;

/** The orchestrator logged a decision. */
export const DecisionAddedEvent = z.object({
  type: z.literal('decision.added'),
  workspace: WorkspaceId,
  decision: Decision,
});
export type DecisionAddedEvent = z.infer<typeof DecisionAddedEvent>;

export const PostCreatedEvent = z.object({
  type: z.literal('post.created'),
  workspace: WorkspaceId,
  post: Post,
});
export type PostCreatedEvent = z.infer<typeof PostCreatedEvent>;

/**
 * @entity post-draft
 * @holds The text of a post an agent is still writing: workspace, agent, draft id (the post tool call's id) and the text so far. Carried to the browser as this event; never stored.
 * @invariant Text so far only grows within one draft id.
 * @invariant A draft ends when that agent's post lands, or is abandoned when its turn ends or is interrupted.
 * @invariant Events are cumulative, so a dropped event loses nothing.
 * @dependsOn agent
 */
export const PostDraftingEvent = z.object({
  type: z.literal('post.drafting'),
  workspace: WorkspaceId,
  agent: AgentId,
  /** The post tool call's id: one draft per call. */
  draftId: z.string(),
  /** All of the post's message written so far. */
  text: z.string(),
});
export type PostDraftingEvent = z.infer<typeof PostDraftingEvent>;

export const ArtifactVersionEvent = z.object({
  type: z.literal('artifact.version'),
  workspace: WorkspaceId,
  artifact: Artifact,
  version: VersionNumber,
});
export type ArtifactVersionEvent = z.infer<typeof ArtifactVersionEvent>;

export const ArtifactArchivedEvent = z.object({
  type: z.literal('artifact.archived'),
  workspace: WorkspaceId,
  artifact: Artifact,
});
export type ArtifactArchivedEvent = z.infer<typeof ArtifactArchivedEvent>;

export const AnswersChangedEvent = z.object({
  type: z.literal('answers.changed'),
  workspace: WorkspaceId,
  artifact: ArtifactId,
  set: AnswerSet,
});
export type AnswersChangedEvent = z.infer<typeof AnswersChangedEvent>;

/** The held messages of the workspace changed: one was held, delivered or cancelled. Carries all of them. */
export const HeldChangedEvent = z.object({
  type: z.literal('held.changed'),
  workspace: WorkspaceId,
  held: z.array(HeldMessage),
});
export type HeldChangedEvent = z.infer<typeof HeldChangedEvent>;

/** A permission request appeared, or its answer changed. */
export const PermissionChangedEvent = z.object({
  type: z.literal('permission.changed'),
  workspace: WorkspaceId,
  request: PermissionRequest,
});
export type PermissionChangedEvent = z.infer<typeof PermissionChangedEvent>;

/** Something changed in a repo's dyffle session: a dyffle (the branch, a commit, the uncommitted changes), a build, or a review. */
export const MapChangedEvent = z.object({
  type: z.literal('map.changed'),
  workspace: WorkspaceId,
  repo: RepoName,
  aspect: z.enum(['views', 'status', 'review']),
});
export type MapChangedEvent = z.infer<typeof MapChangedEvent>;

/** The user's seen mark on an artifact went up. */
export const ArtifactSeenEvent = z.object({
  type: z.literal('artifact.seen'),
  workspace: WorkspaceId,
  artifact: ArtifactId,
  version: VersionNumber,
});
export type ArtifactSeenEvent = z.infer<typeof ArtifactSeenEvent>;

/** A workspace was created, archived or restored: its line in the workspace list changed, or it came or went. */
export const WorkspaceChangedEvent = z.object({
  type: z.literal('workspace.changed'),
  workspace: WorkspaceId,
  change: z.enum(['created', 'archived', 'restored']),
});
export type WorkspaceChangedEvent = z.infer<typeof WorkspaceChangedEvent>;

/** A one-off session was created. It belongs to no workspace, so it travels on the hub stream only. */
export const SessionAddedEvent = z.object({
  type: z.literal('session.added'),
  session: OneOffSession,
});
export type SessionAddedEvent = z.infer<typeof SessionAddedEvent>;

/** A one-off session's status, cost, last-active time, title or open flag changed. Carries the whole session. */
export const SessionUpdatedEvent = z.object({
  type: z.literal('session.updated'),
  session: OneOffSession,
});
export type SessionUpdatedEvent = z.infer<typeof SessionUpdatedEvent>;

/** One entry appended to a one-off session's log. */
export const SessionLogEvent = z.object({
  type: z.literal('session.event'),
  session: OneOffSessionId,
  entry: SessionLogEntry,
});
export type SessionLogEvent = z.infer<typeof SessionLogEvent>;

/** Everything `core` announces. Add a member here to add an event. */
export const DomainEvent = z.discriminatedUnion('type', [
  AgentAddedEvent,
  AgentStatusEvent,
  AgentClosedEvent,
  AgentReopenedEvent,
  AgentStepEvent,
  AgentTurnEvent,
  TaskChangedEvent,
  MetricsChangedEvent,
  DecisionAddedEvent,
  PostCreatedEvent,
  PostDraftingEvent,
  ArtifactVersionEvent,
  ArtifactArchivedEvent,
  ArtifactSeenEvent,
  AnswersChangedEvent,
  HeldChangedEvent,
  PermissionChangedEvent,
  MapChangedEvent,
  WorkspaceChangedEvent,
  SessionAddedEvent,
  SessionUpdatedEvent,
  SessionLogEvent,
]);
export type DomainEvent = z.infer<typeof DomainEvent>;

/**
 * The name of a second, content-free event on each workspace's stream: some workspace's line
 * in the strip changed, so fetch `GET /api/workspaces` again. It keeps the strip live with no
 * extra connection, and other workspaces' content stays off this stream.
 */
export const WORKSPACES_CHANGED = 'workspaces.changed';

/** The events of one workspace, which its own stream carries: every domain event that names a workspace. */
export type WorkspaceDomainEvent = Extract<DomainEvent, { workspace: string }>;

/** A new artifact version, as the hub stream carries it: the summary the review shelf shows, not the whole artifact. */
export const HubArtifactVersionEvent = z.object({
  type: z.literal('artifact.version'),
  workspace: WorkspaceId,
  artifact: ArtifactId,
  title: z.string(),
  version: VersionNumber,
  by: ShelfEntry.shape.by,
  note: z.string(),
  at: z.iso.datetime(),
});
export type HubArtifactVersionEvent = z.infer<typeof HubArtifactVersionEvent>;

/** Content-free: some workspace's summary, or what waits in it, changed (status, a post, feedback, an archive). Fetch again. */
export const HubWorkspacesChangedEvent = z.object({
  type: z.literal(WORKSPACES_CHANGED),
  workspace: WorkspaceId,
});
export type HubWorkspacesChangedEvent = z.infer<typeof HubWorkspacesChangedEvent>;

/**
 * What `GET /api/events`, the hub stream that belongs to no workspace, carries. Add a member here, and its
 * projection in the server's hub stream, to put more on it.
 */
export const HubEvent = z.discriminatedUnion('type', [
  SessionAddedEvent,
  SessionUpdatedEvent,
  SessionLogEvent,
  HubArtifactVersionEvent,
  ArtifactSeenEvent,
  HubWorkspacesChangedEvent,
]);
export type HubEvent = z.infer<typeof HubEvent>;
