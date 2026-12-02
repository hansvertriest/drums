import type { Task } from '@drums/protocol';

const attr = (value: string) => value.replace(/["<>\n]/g, ' ');

/** The first message of an agent started for a task. */
export const taskOpening = (task: Task, from: string) =>
  `<drums-task id="${task.id}" title="${attr(task.title)}" from="${attr(from)}">
${task.instruction}
</drums-task>

Work on this task only. When it is done, call report_back with what you did and what came out of it: that summary is all ${from} gets. If you can't go on without an answer, call request_input: the question goes to ${from}, not to the user. You don't hand over: other work is ${from}'s to delegate.`;

/** What the agent that delegated a task hears about it: the result, the failure or the question. */
export const taskUpdate = (task: Task, text?: string) =>
  `<drums-task-update id="${task.id}" status="${task.status}" title="${attr(task.title)}">${text ? `\n${text}\n` : ''}</drums-task-update>`;

/** The answer to a task agent's question. */
export const taskAnswer = (task: Task, from: string, text: string) =>
  `<drums-task-answer id="${task.id}" from="${attr(from)}">
${text}
</drums-task-answer>`;
