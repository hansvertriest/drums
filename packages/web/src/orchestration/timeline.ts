import type { AgentId, Artifact, ArtifactVersion, Task } from '@drums/protocol';
import { FINAL_TASK_STATUSES } from '@drums/protocol';

/** From this many tasks on, the finished ones fold into one row (spec §2). */
export const FOLD_AT = 20;

/** An artifact on the node of the agent that posted its latest version. */
export interface ArtifactCard {
  artifact: Artifact;
  latest: ArtifactVersion;
  /** Who posted version 1. */
  createdBy: AgentId;
}

/** What a node keeps of an artifact it created that another agent edited last. */
export interface MovedLine {
  artifact: Artifact;
  to: AgentId;
}

export interface NodeArtifacts {
  cards: ArtifactCard[];
  moved: MovedLine[];
}

/**
 * Groups artifacts by their latest editor: the card sits with whoever posted the latest version,
 * and the creator keeps a moved line if that is someone else. Pass the artifacts to show
 * (archived ones left out); one without versions has no editor and is skipped.
 */
export function groupByLatestEditor(artifacts: readonly Artifact[]): Map<AgentId, NodeArtifacts> {
  const nodes = new Map<AgentId, NodeArtifacts>();
  const nodeOf = (agent: AgentId) => {
    let node = nodes.get(agent);
    if (!node) nodes.set(agent, (node = { cards: [], moved: [] }));
    return node;
  };
  for (const artifact of artifacts) {
    const first = artifact.versions[0];
    const latest = artifact.versions.at(-1);
    if (!first || !latest) continue;
    nodeOf(latest.by).cards.push({ artifact, latest, createdBy: first.by });
    if (first.by !== latest.by) nodeOf(first.by).moved.push({ artifact, to: latest.by });
  }
  return nodes;
}

/** A finished task folds its moved lines into one "n moved" row. */
export const foldsMoved = (task: Task | undefined) => task !== undefined && FINAL_TASK_STATUSES.includes(task.status);

export const isOpenTask = (task: Task) => !FINAL_TASK_STATUSES.includes(task.status);

export type SpineEntry<M> = { kind: 'message'; at: string; message: M } | { kind: 'task'; at: string; task: Task };

export interface Timeline<M> {
  /** What folded into the "n done" row at the top; absent below `FOLD_AT` tasks. */
  fold?: { tasks: Task[]; messages: M[] };
  entries: SpineEntry<M>[];
}

/**
 * The orchestrator's spine: its messages and the tasks, oldest first. At `foldAt` tasks or more,
 * the finished tasks fold, with the messages before the first open task (or, when every task is
 * finished, before the last one, so the latest word stays in view). Open tasks never fold.
 */
export function buildTimeline<M extends { at: string }>(tasks: readonly Task[], messages: readonly M[], foldAt = FOLD_AT): Timeline<M> {
  const entries: SpineEntry<M>[] = [
    ...messages.map((message): SpineEntry<M> => ({ kind: 'message', at: message.at, message })),
    ...tasks.map((task): SpineEntry<M> => ({ kind: 'task', at: task.createdAt, task })),
  ].sort((a, b) => a.at.localeCompare(b.at));
  if (tasks.length < foldAt) return { entries };

  const firstOpen = entries.findIndex((entry) => entry.kind === 'task' && isOpenTask(entry.task));
  const lastTask = entries.length - 1 - [...entries].reverse().findIndex((entry) => entry.kind === 'task');
  const cut = firstOpen >= 0 ? firstOpen : lastTask;
  const fold: { tasks: Task[]; messages: M[] } = { tasks: [], messages: [] };
  const kept: SpineEntry<M>[] = [];
  entries.forEach((entry, index) => {
    if (entry.kind === 'task' && !isOpenTask(entry.task)) fold.tasks.push(entry.task);
    else if (entry.kind === 'message' && index < cut) fold.messages.push(entry.message);
    else kept.push(entry);
  });
  return { fold, entries: kept };
}
