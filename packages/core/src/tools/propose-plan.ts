import { z } from 'zod';
import { defineTool, jsonResult } from './tool-definition.js';

export const proposePlanTool = defineTool({
  id: 'propose_plan',
  description: `Ask the user to approve your plan: the tasks you mean to delegate, in order, each with its role.
Call it before delegating, when the workspace asks for approved plans (delegate says so), and again when the plan changes a lot. Then end your turn: the answer arrives as a <drums-gate kind="plan"> message.`,
  input: z.object({
    tasks: z
      .array(z.object({ title: z.string().trim().min(1).max(80), role: z.string().min(1) }))
      .min(1)
      .max(30)
      .describe('The tasks, in the order you mean to delegate them.'),
  }),
  async handle({ tasks }, { workspace, agent, services }) {
    // Approving the plan approves the design: not one that can't be read, which would look all built.
    const unreadable = (await services.code.models(workspace)).flatMap(({ repo, model }) => (model.designError !== undefined ? [`- ${repo}: ${model.designError}`] : []));
    if (unreadable.length > 0) {
      return { text: [`A design file can't be read, so the plan can't name it. Fix it, then propose the plan again:`, ...unreadable].join('\n'), isError: true };
    }
    await services.orchestration.proposePlan(workspace, agent, tasks);
    return jsonResult({ status: 'waiting for the user', next: 'End your turn now. Their answer arrives as a <drums-gate> message.' });
  },
});
