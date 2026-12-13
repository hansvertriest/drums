/** @mechanic agent-tools */
import { createRegistry, type Registry } from '../registry/registry.js';
import { answerTaskTool } from './answer-task.js';
import { artifactCreateTool } from './artifact-create.js';
import { artifactListTool } from './artifact-list.js';
import { artifactReadTool } from './artifact-read.js';
import { artifactUpdateTool } from './artifact-update.js';
import { delegateTool } from './delegate.js';
import { cancelTaskTool } from './cancel-task.js';
import { decideTool } from './decide.js';
import { feedTool } from './feed.js';
import { finishJobTool } from './finish-job.js';
import { handoverTool } from './handover.js';
import { impactTool } from './impact.js';
import { modelElementTool } from './model-element.js';
import { postTool } from './post.js';
import { applyChangesTool } from './apply-changes.js';
import { proposeChangeTool } from './propose-change.js';
import { proposePlanTool } from './propose-plan.js';
import { reportBackTool } from './report-back.js';
import { requestInputTool } from './request-input.js';
import { retryTaskTool } from './retry-task.js';
import { taskBoardTool } from './task-board.js';
import type { ToolDefinition } from './tool-definition.js';

/** Add a tool: one new file in this folder, one line here. */
export const tools: readonly ToolDefinition[] = [
  postTool,
  artifactListTool,
  artifactReadTool,
  artifactCreateTool,
  artifactUpdateTool,
  requestInputTool,
  handoverTool,
  feedTool,
  impactTool,
  modelElementTool,
  delegateTool,
  reportBackTool,
  answerTaskTool,
  retryTaskTool,
  cancelTaskTool,
  taskBoardTool,
  decideTool,
  proposePlanTool,
  finishJobTool,
  proposeChangeTool,
  applyChangesTool,
];

export type ToolRegistry = Registry<ToolDefinition>;

export function createToolRegistry(entries: readonly ToolDefinition[] = tools): ToolRegistry {
  return createRegistry('tool', entries);
}
