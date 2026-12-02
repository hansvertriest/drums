import { TaskId } from '@drums/protocol';
import { z } from 'zod';
import { defineTool, jsonResult } from './tool-definition.js';

export const decideTool = defineTool({
  id: 'decide',
  description: `Log a decision you made on your own, with why. The user follows your work through this log, and you read it again after your session starts fresh.
Call it for every choice the user might question: a split of the work, a role, a retry, a scope call, an answer you gave a sub-agent.`,
  input: z.object({
    decision: z.string().min(1).max(300).describe('What you decided, in one line.'),
    reason: z.string().min(1).max(1000).describe('Why, in a sentence or two.'),
    task: TaskId.optional().describe('The task it is about, if one.'),
  }),
  async handle(request, { workspace, agent, services }) {
    const logged = await services.orchestration.decide(workspace, agent, request);
    return jsonResult({ logged: logged.seq });
  },
});
