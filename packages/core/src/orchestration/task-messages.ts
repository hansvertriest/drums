import type { Task } from '@drums/protocol';

const attr = (value: string) => value.replace(/["<>\n]/g, ' ');

/** The first message of an agent started for a task. */
export const taskOpening = (task: Task, from: string) =>
  `<drums-task id="${task.id}" title="${attr(task.title)}" from="${attr(from)}">
${task.instruction}
</drums-task>

Work on this task only. When it is done, call report_back with what you did and what came out of it: that summary is all ${from} gets.`;

/** What the agent that delegated a task hears about it. */
export const taskUpdate = (task: Task) => {
  const body = task.status === 'done' ? task.result : task.status === 'failed' ? task.failure : undefined;
  return `<drums-task-update id="${task.id}" status="${task.status}" title="${attr(task.title)}">${body ? `\n${body}\n` : ''}</drums-task-update>`;
};
