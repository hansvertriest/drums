import { toldWrapper } from '../told/told.js';
import { inCore, notOrchestrator, orchestratorOnly, talksToUser, type MessageBlock } from '../anatomy/block.js';
import type { PermissionDecision, PermissionRequest, Retrospective, RoleId, Task, TaskUsage } from '@drums/protocol';

const attr = (value: string) => value.replace(/["<>\n]/g, ' ');

/** The first message of an agent started for a task. */
export const taskOpening = (task: Task, from: string) =>
  `<drums-task id="${task.id}" title="${attr(task.title)}" from="${attr(from)}">
${task.instruction}
</drums-task>

Work on this task only. When it is done, call report_back with what you did and what came out of it: that summary is all ${from} gets. If you can't go on without an answer, call request_input: the question goes to ${from}, not to the user. You don't hand over: other work is ${from}'s to delegate.`;

const thousands = (n: number) => (n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));
const minutes = (ms: number) => (ms < 60_000 ? `${Math.round(ms / 1000)}s` : `${Math.round(ms / 60_000)}m`);

/** One short line of what a task cost, for the agent that delegated it. */
export const usageLine = (usage: TaskUsage) =>
  `cost $${usage.costUsd.toFixed(2)} · ${usage.calls} calls · ${thousands(usage.avgContext)} context/call · ${minutes(usage.durationMs)}`;

/** What the agent that delegated a task hears about it: the result, the failure or the question, and what it cost so far. */
export const taskUpdate = (task: Task, text?: string, usage?: TaskUsage) => {
  const cost = usage ? ` usage="${usageLine(usage)}"` : '';
  return `<drums-task-update id="${task.id}" status="${task.status}"${task.partial ? ' partial="true"' : ''} title="${attr(task.title)}"${cost}>${text ? `\n${text}\n` : ''}</drums-task-update>`;
};

/** The answer to a task agent's question. */
export const taskAnswer = (task: Task, from: string, text: string) =>
  `<drums-task-answer id="${task.id}" from="${attr(from)}">
${text}
</drums-task-answer>`;

/** A repo's design, by the ids its code doesn't match yet. */
export interface DesignPending {
  repo: string;
  /** The design file, so the user can read what they approve. */
  path: string;
  planned: string[];
  differs: string[];
  /** Why the design file can't be read, or dyffle can't start with it: then `planned` and `differs` are of the previous design, if any. */
  error?: string;
}

/**
 * One line per repo: `api: planned a, b; differs c`, that all of it is built, or that its design can't be read.
 * `withPath` adds where the design file is, for a design the user still has to read.
 */
export const designLines = (designs: readonly DesignPending[], withPath = false) =>
  designs.map(({ repo, path, planned, differs, error }) => {
    const where = withPath ? ` (${path})` : '';
    if (error !== undefined) return `- ${repo}: design unreadable: ${error}${where}`;
    const parts = [...(planned.length > 0 ? [`planned ${planned.join(', ')}`] : []), ...(differs.length > 0 ? [`differs ${differs.join(', ')}`] : [])];
    return `- ${repo}: ${parts.length > 0 ? parts.join('; ') : 'all built'}${where}`;
  });

/**
 * A plan as the user reads it in its row. With a design, it names it (Q3): approving the plan approves the design.
 * Each design's file, and the Architect's question artifact by title if there is one, so the user can read what they approve.
 */
export const planText = (steps: ReadonlyArray<{ title: string; role: RoleId }>, nameOf: (role: RoleId) => string, designs: readonly DesignPending[] = [], questions?: string) => {
  const plan = steps.map((step, i) => `${i + 1}. ${step.title} (${nameOf(step.role)})`).join('\n');
  if (designs.length === 0) return plan;
  const asked = questions ? `\nThe Architect's questions: the artifact "${questions}".` : '';
  return `${plan}\n\nDesign (approving this plan approves it):\n${designLines(designs, true).join('\n')}${asked}`;
};

/** What the agent hears when the user answered one of its gates. */
export function gateAnswer(row: PermissionRequest, decision: PermissionDecision, task?: Task): string {
  const verdict = decision === 'allow' ? 'approved' : 'denied';
  const what =
    row.gate?.kind === 'plan'
      ? decision === 'allow'
        ? 'The user approved your plan. Delegate its tasks.'
        : 'The user denied your plan. Ask what they want changed, or propose another.'
      : decision === 'allow'
        ? `The user approved delegating "${row.gate?.title}". It is task ${task?.id}, queued.`
        : `The user denied delegating "${row.gate?.title}". Don't delegate it again without asking them.`;
  return `<drums-gate kind="${row.gate?.kind}" decision="${verdict}">\n${what}\n</drums-gate>`;
}

/** The one extra turn of a task that reached its size. */
export const WRAP_UP =
  "You've reached this task's size. Commit what works, then call report_back with what's done and exactly what's left.";

/** A turn of a role that talks to the user hit its ceiling: it checks in with the user, and its task goes on. */
export const TURN_LIMIT = 'You hit the limit for this turn. Post what you found so far, then call request_input.';

/** What the orchestrator writes a retrospective from, on request or after finishing the job. */
export const retroRequest = (data: Retrospective) =>
  `<drums-retro-request>\n${JSON.stringify(data)}\n</drums-retro-request>\n\nWrite the retrospective artifact as your approach describes, then call request_input.`;

const TASK_MESSAGES = 'orchestration/task-messages.ts';

/** The orchestration messages, for the anatomy: what a task agent gets, then what the orchestrator gets. */
export const taskMessages: readonly MessageBlock[] = [
  {
    id: 'message:drums-task',
    title: '<drums-task>',
    source: inCore(TASK_MESSAGES, 'taskOpening'),
    where: 'on-event',
    when: 'the first message of an agent started for a task in an orchestrated workspace',
    description: 'The task\'s id, title, who delegated it and its instruction, then a fixed line on reporting back.',
    appliesTo: notOrchestrator,
  },
  {
    id: 'message:drums-task-answer',
    title: '<drums-task-answer>',
    source: inCore(TASK_MESSAGES, 'taskAnswer'),
    where: 'on-event',
    when: 'the orchestrator answers the task agent\'s request_input',
    description: 'The answer, and who gave it.',
    appliesTo: notOrchestrator,
  },
  {
    id: 'message:task-wrap-up',
    title: 'Task wrap-up',
    source: inCore(TASK_MESSAGES, 'WRAP_UP'),
    where: 'on-event',
    when: 'a task agent reached its task\'s size: one extra turn',
    description: 'Commit what works and report what is done and left.',
    text: WRAP_UP,
    appliesTo: notOrchestrator,
  },
  {
    id: 'message:task-turn-limit',
    title: 'Turn limit',
    source: inCore(TASK_MESSAGES, 'TURN_LIMIT'),
    where: 'on-event',
    when: 'a task turn of a role that talks to the user hit its ceiling',
    description: 'Post what it found so far and ask the user; its task goes on.',
    text: TURN_LIMIT,
    appliesTo: talksToUser,
  },
  {
    id: 'message:drums-task-update',
    title: '<drums-task-update>',
    source: inCore(TASK_MESSAGES, 'taskUpdate'),
    where: 'on-event',
    when: 'a delegated task is done, failed, cancelled or waits on a question',
    description: 'The task\'s id, status and title, its result, failure or question, and what it cost so far.',
    appliesTo: orchestratorOnly,
  },
  {
    id: 'message:drums-gate',
    title: '<drums-gate>',
    source: inCore(TASK_MESSAGES, 'gateAnswer'),
    where: 'on-event',
    when: 'the user approved or denied a plan or a delegation',
    description: 'The kind of gate, the decision and what to do next.',
    appliesTo: orchestratorOnly,
  },
  {
    id: 'message:drums-retro-request',
    title: '<drums-retro-request>',
    source: inCore(TASK_MESSAGES, 'retroRequest'),
    where: 'on-event',
    when: 'the user asks for a retrospective',
    description: 'The job\'s data as JSON, then a line asking for the retrospective artifact and request_input.',
    appliesTo: orchestratorOnly,
  },
];

/** A message in one of these formats, labelled for "What it was told". */
export const taskTold = (id: string, text: string) => toldWrapper(taskMessages.find((block) => block.id === id) ?? { id, title: id }, text);
