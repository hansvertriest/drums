import { z } from 'zod';
import { defineTool, jsonResult } from './tool-definition.js';

export const finishJobTool = defineTool({
  id: 'finish_job',
  description: `Say the job is done: the goal is met, or nothing more can usefully be done. Refused while tasks are still open.
Call it once, at the end. It removes the workspace's design files: from then on the tags in the code are the model. It answers with the job's retrospective data, and with any design ids still planned or differing, or a design that couldn't be read: write the retrospective artifact from it, as your approach describes, then call request_input.`,
  input: z.object({
    summary: z.string().min(1).describe('What was done, in a few sentences, for the user. Markdown.'),
  }),
  async handle({ summary }, { workspace, agent, services }) {
    const { retrospective, unbuilt } = await services.orchestration.finishJob(workspace, agent, summary);
    const left =
      unbuilt.length > 0
        ? { unbuilt, designNote: 'The design was removed with these ids still planned or differing, or unreadable (error): your finish note lists them. Name them in the retrospective too, as work left.' }
        : {};
    return jsonResult({ finished: true, retrospective, ...left, next: 'Write the retrospective artifact as your approach describes, then call request_input.' });
  },
});
