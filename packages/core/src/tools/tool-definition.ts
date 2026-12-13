/**
 * @mechanic agent-tools
 * @responsibility Define the tools agents call, bind them to their caller and list them.
 * @hides How input is validated and how refusals become text the agent can act on.
 * @interface `defineTool` with an input schema and a handler over `ToolServices`; `bindTool` gives a tool the backend can call.
 * @dependsOn artifact-versions, posts-feed, registry, task
 */
import type { AgentId, ArtifactKindId, Decision, Proposal, ProposalChange, ProposalTarget, Retrospective, RoleId, Task, TaskId, TaskKind, ToolId, WorkspaceId } from '@drums/protocol';
import type { z } from 'zod';
import type { ArtifactService } from '../artifacts/artifact-service.js';
import type { CodeService } from '../code/code-service.js';
import type { ToolCallResult } from '../ports/agent-backend.js';
import type { PostService } from '../posts/post-service.js';

/** What tools may call. Services only, never adapters. */
export interface ToolServices {
  posts: PostService;
  artifacts: ArtifactService;
  agents: {
    requestInput(workspace: WorkspaceId, agent: AgentId, reason: string): Promise<void>;
    /** Records a handover, to fire when the agent's turn really ends. A refusal says why, so the agent can correct it. */
    handover(workspace: WorkspaceId, agent: AgentId, request: { role: RoleId; instruction: string }): Promise<void>;
    /** Agent ids mean nothing to another agent: this is how a tool names them. */
    namer(workspace: WorkspaceId): Promise<(agent: AgentId) => string>;
  };
  code: Pick<CodeService, 'impact' | 'models'>;
  /** Delegating tasks and reporting on them. Defined here, implemented by `orchestration/`, so tools don't depend on it. */
  orchestration: {
    /** Undefined when the user must OK it first. */
    delegate(workspace: WorkspaceId, by: AgentId, request: { role: RoleId; title: string; instruction: string; size?: 'S' | 'M' | 'L' | undefined; kind?: TaskKind | undefined }): Promise<Task | undefined>;
    proposePlan(workspace: WorkspaceId, by: AgentId, steps: ReadonlyArray<{ title: string; role: RoleId }>): Promise<void>;
    /** `unbuilt`: per repo, the design ids still planned or differing when its design file was removed. */
    finishJob(workspace: WorkspaceId, by: AgentId, summary: string): Promise<{ retrospective: Retrospective; unbuilt: Array<{ repo: string; planned: string[]; differs: string[]; error?: string }> }>;
    report(workspace: WorkspaceId, agent: AgentId, summary: string): Promise<void>;
    answer(workspace: WorkspaceId, by: AgentId, task: TaskId, text: string): Promise<Task>;
    retry(workspace: WorkspaceId, by: AgentId, task: TaskId, instruction?: string): Promise<Task>;
    cancel(workspace: WorkspaceId, by: AgentId, task: TaskId): Promise<Task[]>;
    /** Every task, as the orchestrator reads it. */
    board(workspace: WorkspaceId): Promise<unknown[]>;
    decide(workspace: WorkspaceId, agent: AgentId, request: { decision: string; reason: string; task?: TaskId | undefined }): Promise<Decision>;
  };
  /** Changes proposed from a retrospective. Applying reads the user's sent answers; the agent's word counts for nothing. */
  proposals: {
    propose(workspace: WorkspaceId, by: AgentId, request: { target: ProposalTarget; reason: string } & ProposalChange): Promise<{ proposal: Proposal; diff: string; control: string }>;
    apply(workspace: WorkspaceId): Promise<{ applied: Array<{ id: string; result: string }>; skipped: string[]; stale: Array<{ id: string; reason: string }>; waiting: string[] }>;
  };
}

/** Knows the calling agent, so attribution is automatic. */
export interface ToolContext {
  workspace: WorkspaceId;
  agent: AgentId;
  /** The calling role's kind for new artifacts. */
  defaultArtifactKind?: ArtifactKindId;
  services: ToolServices;
}

export type ToolResult = ToolCallResult;

export interface ToolDefinition<I = unknown> {
  id: ToolId;
  /** Says WHEN to use it, not only what it does (spec §6.1). */
  description: string;
  input: z.ZodObject<z.ZodRawShape> & z.ZodType<I>;
  handle(input: I, ctx: ToolContext): Promise<ToolResult>;
}

/**
 * Keeps a tool's input type and handler together while erasing `I` for the
 * registry list. The cast is safe if callers parse with `tool.input` first.
 */
export function defineTool<S extends z.ZodRawShape>(tool: {
  id: ToolId;
  description: string;
  input: z.ZodObject<S>;
  handle(input: z.infer<z.ZodObject<S>>, ctx: ToolContext): Promise<ToolResult>;
}): ToolDefinition {
  return tool as unknown as ToolDefinition;
}

export const jsonResult = (value: unknown, isError = false): ToolResult => ({
  text: JSON.stringify(value),
  ...(isError ? { isError } : {}),
});
