import { z } from 'zod';
import { defineTool, jsonResult } from './tool-definition.js';

export const finishJobTool = defineTool({
  id: 'finish_job',
  description: `Say the job is done: the goal is met, or nothing more can usefully be done. Refused while tasks are still open.
Call it once, at the end. It answers with the job's retrospective data: write the retrospective artifact from it, as your approach describes, then call request_input.`,
  input: z.object({
    summary: z.string().min(1).describe('What was done, in a few sentences, for the user. Markdown.'),
  }),
  async handle({ summary }, { workspace, agent, services }) {
    const retrospective = await services.orchestration.finishJob(workspace, agent, summary);
    return jsonResult({ finished: true, retrospective, next: 'Write the retrospective artifact as your approach describes, then call request_input.' });
  },
});
