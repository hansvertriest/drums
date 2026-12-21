import { z } from 'zod';
import { ImageType, MAX_IMAGE_BASE64, MAX_IMAGES } from './image.js';
import { AnswerSet, Answers, Artifact, ArtifactVersion } from './artifact.js';
import { Focus } from './focus.js';
import { HeldMessage } from './held.js';
import { AgentId, ArtifactKindId, BranchName, RepoName, RoleId, ToolId, VersionNumber } from './ids.js';
import { PermissionDecision } from './permission.js';
import { Post, Step } from './post.js';
import { Task, TaskId } from './task.js';
import { Autonomy, Budget, Workspace, WorkspaceMode, WorkspaceSummary } from './workspace.js';

/** `GET /api/health` */
export const HealthResponse = z.object({
  status: z.literal('ok'),
  time: z.iso.datetime(),
  roles: z.array(RoleId),
  tools: z.array(ToolId),
  artifactKinds: z.array(ArtifactKindId),
});
export type HealthResponse = z.infer<typeof HealthResponse>;

/** Every refused request answers with this. `code` names a refusal the client acts on, such as `untrusted-folder`. */
export const ApiError = z.object({ error: z.string(), code: z.string().optional() });
export type ApiError = z.infer<typeof ApiError>;

/** `GET /api/workspaces` */
export const WorkspaceList = z.array(WorkspaceSummary);
export type WorkspaceList = z.infer<typeof WorkspaceList>;

/** `POST /api/workspaces` */
export const CreateWorkspaceRequest = z
  .object({
    /**
     * Without one the workspace opens empty: an orchestrated one takes the first message as its goal, and another
     * waits for Add agent. The New workspace dialog sends none.
     */
    goal: z.string().trim().min(1).max(20_000).optional(),
    repos: z.array(z.object({ name: RepoName, base: BranchName })).max(20).default([]),
    /**
     * Must not exist yet in any repo. Without it, drums makes `drums/<slug of the name>`, with `-2`, `-3`, … if that
     * is taken; the workspace says which branch it got.
     */
    branch: BranchName.optional(),
    /** The workspace's name, as typed in the dialog; with a goal, replaces the picker's title. */
    title: z.string().trim().min(1).max(300).optional(),
    /** Skips the role picker: exactly these agents start, with exactly this text. */
    agents: z.array(z.object({ role: RoleId, instruction: z.string().trim().min(1).max(20_000) })).min(1).max(20).optional(),
    /** `orchestrated` starts one orchestrator on the goal instead of the picked roles. */
    mode: WorkspaceMode.optional(),
    /** The strategy an orchestrated workspace runs. Without it, the default one. */
    strategy: z.string().min(1).optional(),
  })
  .refine((request) => request.goal !== undefined || request.title !== undefined, { message: 'Give the workspace a name.', path: ['title'] });
export type CreateWorkspaceRequest = z.infer<typeof CreateWorkspaceRequest>;

/** `PATCH /api/workspaces/:ws`: how freely an orchestrated workspace may go on. `budget: null` removes it. */
export const UpdateWorkspaceRequest = z.object({ autonomy: Autonomy.optional(), budget: Budget.nullable().optional(), strategy: z.string().min(1).optional() });

export type UpdateWorkspaceRequest = z.infer<typeof UpdateWorkspaceRequest>;

/** `GET /api/workspaces/:ws`: everything the page needs but version content. */
export const WorkspaceState = z.object({
  workspace: Workspace,
  posts: z.array(Post),
  steps: z.array(Step),
  artifacts: z.array(Artifact),
  /** The latest version's answers per artifact, pending or sent. */
  answers: z.array(AnswerSet),
  /** Oldest first. Empty unless the workspace is orchestrated. */
  tasks: z.array(Task),
  /** Messages and Send groups waiting for their agent's turn to end, oldest first. */
  held: z.array(HeldMessage),
});
export type WorkspaceState = z.infer<typeof WorkspaceState>;

/** `POST /api/workspaces/:ws/begin`: an orchestrated workspace opened without a goal. Answers with the orchestrator, started on it. */
export const BeginWorkspaceRequest = z.object({ goal: z.string().trim().min(1).max(20_000) });
export type BeginWorkspaceRequest = z.infer<typeof BeginWorkspaceRequest>;

/** `POST /api/workspaces/:ws/agents`: drums picks the role. Answers with the new `Agent`. */
export const AddAgentRequest = z.object({ instruction: z.string().trim().min(1).max(20_000) });
export type AddAgentRequest = z.infer<typeof AddAgentRequest>;

/** `POST /api/workspaces/:ws/agents/:a/messages`. Images as base64. */
export const SendMessageRequest = z
  .object({
    text: z.string().trim().max(100_000),
    focus: Focus.optional(),
    /** The task the user was looking at in an orchestrated workspace. */
    about: TaskId.optional(),
    images: z.array(z.object({ type: ImageType, data: z.base64().max(MAX_IMAGE_BASE64) })).max(MAX_IMAGES).default([]),
  })
  .refine((request) => request.text.length > 0 || request.images.length > 0, 'Write a message or add an image.');
export type SendMessageRequest = z.infer<typeof SendMessageRequest>;

/** `GET /api/workspaces/:ws/artifacts/:id/versions/:v` */
export const VersionResponse = z.object({
  version: ArtifactVersion,
  content: z.string(),
  /** Answers given on this version, so an old version shows what was sent. */
  answers: Answers,
});
export type VersionResponse = z.infer<typeof VersionResponse>;

/** `PUT /api/workspaces/:ws/artifacts/:id/answers` */
export const SaveAnswersRequest = z.object({ version: VersionNumber, answers: Answers });
export type SaveAnswersRequest = z.infer<typeof SaveAnswersRequest>;

/** `POST /api/workspaces/:ws/send` */
export const SendFeedbackRequest = z.object({
  overall: z.string().trim().max(100_000).optional(),
  /** Who gets the note when there are no answers to go with: the tab the user has open. */
  to: AgentId.optional(),
  /** A group's default recipient (latest editor, or the Coder for code comments) mapped to the open agent it goes to instead. */
  recipients: z.record(AgentId, AgentId).optional(),
  /** Default recipients whose group the user unticked: it stays pending for a later Send. */
  skip: z.array(AgentId).optional(),
});
export type SendFeedbackRequest = z.infer<typeof SendFeedbackRequest>;

/** What `POST /api/workspaces/:ws/send` did: every recipient, and those of them whose group is held because they run. */
export const SendFeedbackResponse = z.object({ recipients: z.array(AgentId), held: z.array(AgentId) });
export type SendFeedbackResponse = z.infer<typeof SendFeedbackResponse>;

/** `POST /api/workspaces/:ws/agents/:a/messages` answers 202 with this: `held` while the agent runs. */
export const SendMessageResponse = z.object({ held: z.boolean() });
export type SendMessageResponse = z.infer<typeof SendMessageResponse>;

/** `GET /api/projects`: the repos a new workspace can attach, by name. No folder paths. */
export const ProjectList = z.array(
  z.object({
    name: RepoName,
    branches: z.array(BranchName),
    /** The branch to offer first. */
    base: BranchName,
  }),
);
export type ProjectList = z.infer<typeof ProjectList>;

const Changes = {
  files: z.number().int().nonnegative(),
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
};

/** `GET /api/workspaces/:ws/map`: what the page needs around the map's frames. */
export const MapState = z.object({
  branch: BranchName.optional(),
  /** Who Send gives the code comments to. */
  commentsTo: AgentId.optional(),
  repos: z.array(
    z.object({
      name: RepoName,
      base: BranchName,
      ...Changes,
      /** Where the frame goes; absent while the repo's session can't run. */
      viewer: z.string().optional(),
      /** Why it can't. */
      error: z.string().optional(),
      /** Comments Send hasn't delivered yet. */
      pendingComments: z.number().int().nonnegative(),
    }),
  ),
});
export type MapState = z.infer<typeof MapState>;

/** `POST /api/workspaces/:ws/agents/:a/permissions/:id` */
export const AnswerPermissionRequest = z.object({ decision: PermissionDecision });
export type AnswerPermissionRequest = z.infer<typeof AnswerPermissionRequest>;
