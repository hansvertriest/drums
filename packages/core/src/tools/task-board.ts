import { z } from 'zod';
import { defineTool, jsonResult } from './tool-definition.js';

export const taskBoardTool = defineTool({
  id: 'task_board',
  description: `See every task in this workspace: its status, role, agent, where it sits in the tree, and its result or failure in short.
A running task marked withUser waits on the user (a Review Buddy in a review): it is not stuck, so leave it be.
Call it when you are unsure where things stand, before deciding what to delegate next.`,
  input: z.object({}),
  async handle(_input, { workspace, services }) {
    return jsonResult({ tasks: await services.orchestration.board(workspace) });
  },
});
