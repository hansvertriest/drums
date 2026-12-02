import { z } from 'zod';
import { defineTool, jsonResult } from './tool-definition.js';

export const reportBackTool = defineTool({
  id: 'report_back',
  description: `Report the result of the task you were given to the agent that delegated it.
Call it once, when the task is done, then end your turn: the task counts as done when your turn ends. Say what you did, what came out of it, and anything left open. Your summary is all that agent gets.`,
  input: z.object({
    summary: z.string().min(1).describe('What you did and what came out of it. Markdown.'),
  }),
  async handle({ summary }, { workspace, agent, services }) {
    await services.orchestration.report(workspace, agent, summary);
    return jsonResult({ status: 'recorded', next: 'End your turn now. The task is done when it ends.' });
  },
});
