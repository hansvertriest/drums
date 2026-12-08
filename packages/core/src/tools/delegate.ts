import { TaskKind, TaskSize } from '@drums/protocol';
import { z } from 'zod';
import { defineTool, jsonResult } from './tool-definition.js';

export const delegateTool = defineTool({
  id: 'delegate',
  description: `Hand a task to a fresh agent of a role, which works on it alone and reports back to you.
Call it for each piece of work another role should do. The agent starts with no memory of this workspace beyond an overview, so put everything it needs in the instruction: the goal, what to read, what done means. You hear back in a <drums-task-update> message when it is done or failed; don't wait for it in this turn.`,
  input: z.object({
    role: z.string().min(1).describe('The id of the role that should do it, such as "coder".'),
    title: z.string().trim().min(1).max(80).describe('A few words, shown in the task tree. Use the title you gave the step in your plan.'),
    instruction: z.string().min(1).describe('All the agent gets from you. Markdown.'),
    kind: TaskKind.optional().describe('build, review, fix, research or design. Say fix for a task that fixes what a review found; otherwise the role decides.'),
    size: TaskSize.optional().describe('How many model calls it may take: S for a small fix, M (default) for a commit-sized step, L only for a big one. At its size it reports what is done and what is left.'),
  }),
  async handle(request, { workspace, agent, services }) {
    const task = await services.orchestration.delegate(workspace, agent, request);
    if (!task) return jsonResult({ status: 'waiting for the user', next: 'The user must OK this delegation. End your turn; their answer arrives as a <drums-gate> message.' });
    return jsonResult({ task: task.id, status: task.status, next: 'It starts as soon as a slot is free. Its result arrives as a <drums-task-update> message.' });
  },
});
