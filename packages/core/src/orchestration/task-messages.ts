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

/** A plan as the user reads it in its row. */
export const planText = (steps: ReadonlyArray<{ title: string; role: RoleId }>, nameOf: (role: RoleId) => string) =>
  steps.map((step, i) => `${i + 1}. ${step.title} (${nameOf(step.role)})`).join('\n');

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

/** What the orchestrator writes a retrospective from, on request or after finishing the job. */
export const retroRequest = (data: Retrospective) =>
  `<drums-retro-request>\n${JSON.stringify(data)}\n</drums-retro-request>\n\nWrite the retrospective artifact as your approach describes, then call request_input.`;
