import { TaskId } from '@drums/protocol';
import { z } from 'zod';
import { defineTool, jsonResult } from './tool-definition.js';

export const answerTaskTool = defineTool({
  id: 'answer_task',
  description: `Answer the question of an agent working on a task you delegated.
Call it when a <drums-task-update status="waiting"> asks you something you can answer. Ask the user with request_input only if you can't.`,
  input: z.object({
    task: TaskId.describe('The id of the waiting task, such as "t3".'),
    text: z.string().min(1).describe('Your answer. Markdown.'),
  }),
  async handle({ task, text }, { workspace, agent, services }) {
    const resumed = await services.orchestration.answer(workspace, agent, task, text);
    return jsonResult({ task: resumed.id, status: resumed.status });
  },
});
