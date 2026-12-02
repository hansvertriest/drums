import { TaskId } from '@drums/protocol';
import { z } from 'zod';
import { defineTool, jsonResult } from './tool-definition.js';

export const cancelTaskTool = defineTool({
  id: 'cancel_task',
  description: `Stop a task you delegated, and every open task under it. Its agent stops at once.
Call it when a task is no longer needed or went the wrong way. To change course, cancel and delegate again.`,
  input: z.object({
    task: TaskId.describe('The id of the task to stop.'),
  }),
  async handle({ task }, { workspace, agent, services }) {
    const cancelled = await services.orchestration.cancel(workspace, agent, task);
    return jsonResult({ cancelled: cancelled.map((t) => t.id) });
  },
});
