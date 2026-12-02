import { TaskId } from '@drums/protocol';
import { z } from 'zod';
import { defineTool, jsonResult } from './tool-definition.js';

export const retryTaskTool = defineTool({
  id: 'retry_task',
  description: `Try a failed task again, on a fresh agent.
Call it after a <drums-task-update status="failed">, when another attempt can succeed. Give a new instruction if the first one was part of the problem; without one, the old instruction is used.`,
  input: z.object({
    task: TaskId.describe('The id of the failed task.'),
    instruction: z.string().min(1).optional().describe('What to do differently. Markdown.'),
  }),
  async handle({ task, instruction }, { workspace, agent, services }) {
    const retry = await services.orchestration.retry(workspace, agent, task, instruction);
    return jsonResult({ task: retry.id, retryOf: task, status: retry.status });
  },
});
