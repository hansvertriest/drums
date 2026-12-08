import type { PermissionDecision, PermissionRequest, RoleId, Task } from '@drums/protocol';

const attr = (value: string) => value.replace(/["<>\n]/g, ' ');

/** The first message of an agent started for a task. */
export const taskOpening = (task: Task, from: string) =>
  `<drums-task id="${task.id}" title="${attr(task.title)}" from="${attr(from)}">
${task.instruction}
</drums-task>

Work on this task only. When it is done, call report_back with what you did and what came out of it: that summary is all ${from} gets. If you can't go on without an answer, call request_input: the question goes to ${from}, not to the user. You don't hand over: other work is ${from}'s to delegate.`;

/** What the agent that delegated a task hears about it: the result, the failure or the question. */
export const taskUpdate = (task: Task, text?: string) =>
  `<drums-task-update id="${task.id}" status="${task.status}"${task.partial ? ' partial="true"' : ''} title="${attr(task.title)}">${text ? `\n${text}\n` : ''}</drums-task-update>`;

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
