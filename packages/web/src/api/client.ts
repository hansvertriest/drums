import {
  Agent,
  AnswerSet,
  BlockSwitches,
  ApiError as ApiErrorBody,
  Artifact,
  MapState,
  PromptAnatomy,
  ProjectList,
  ReviewShelf,
  RoleOptions,
  RolePrompt,
  RolePromptList,
  RolePromptText,
  RolePromptVersions,
  SendFeedbackResponse,
  SendMessageResponse,
  SpeechStatus,
  Strategy,
  StrategyList,
  StrategyVersion,
  ToldTurns,
  TranscriptionResponse,
  VersionResponse,
  Workspace,
  WorkspaceList,
  FolderList,
  OneOffSession,
  SessionDetail,
  SessionList,
  WorkspaceMetrics,
  WorkspaceState,
  type Answer,
  type CreateRoleRequest,
  type CreateStrategyRequest,
  type CustomRoleSettings,
  type CreateWorkspaceRequest,
  type SendFeedbackRequest,
  type SpeakRequest,
  type StrategyDraft,
  type UpdateWorkspaceRequest,
  type ImageType,
  type PermissionDecision,
  type Focus,
  type UpdateSessionRequest,
  type VersionNumber,
} from '@drums/protocol';

/** A refusal from the server, with its message for the user, and its `code` when the client should act on it. */
export class ApiError extends Error {
  override readonly name = 'ApiError';
  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}

interface Parser<T> {
  parse(data: unknown): T;
}

async function request<T>(path: string, schema: Parser<T> | undefined, init?: RequestInit): Promise<T> {
  const response = await fetch(path, init);
  if (!response.ok) {
    const body = ApiErrorBody.safeParse(await response.json().catch(() => undefined));
    throw new ApiError(body.success ? body.data.error : `The server answered ${response.status}.`, body.success ? body.data.code : undefined);
  }
  return schema ? schema.parse(await response.json()) : (undefined as T);
}

const withBody = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

const workspacePath = (ws: string) => `/api/workspaces/${encodeURIComponent(ws)}`;
const rolePath = (role: string) => `/api/roles/${encodeURIComponent(role)}`;
const strategyPath = (id: string) => `/api/strategies/${encodeURIComponent(id)}`;
const sessionPath = (id: string) => `/api/sessions/${encodeURIComponent(id)}`;

/** The typed client for the HTTP API. Everything it returns went through the protocol's schemas. */
export const api = {
  listWorkspaces: () => request('/api/workspaces', WorkspaceList),
  createWorkspace: (body: CreateWorkspaceRequest) => request('/api/workspaces', WorkspaceState, withBody('POST', body)),
  projects: () => request('/api/projects', ProjectList),
  workspace: (ws: string) => request(workspacePath(ws), WorkspaceState),
  metrics: (ws: string) => request(workspacePath(ws) + '/metrics', WorkspaceMetrics),
  requestRetrospective: (ws: string) => request<void>(`${workspacePath(ws)}/retrospective`, undefined, { method: 'POST' }),
  updateWorkspace: (ws: string, body: UpdateWorkspaceRequest) => request(workspacePath(ws), Workspace, withBody('PATCH', body)),
  begin: (ws: string, goal: string) => request(`${workspacePath(ws)}/begin`, Agent, withBody('POST', { goal })),
  addAgent: (ws: string, instruction: string) => request(`${workspacePath(ws)}/agents`, Agent, withBody('POST', { instruction })),
  sendMessage: (ws: string, agent: string, text: string, focus?: Focus, images: Array<{ type: ImageType; data: string }> = [], about?: string) =>
    request(`${workspacePath(ws)}/agents/${encodeURIComponent(agent)}/messages`, SendMessageResponse, withBody('POST', { text, focus, ...(about ? { about } : {}), ...(images.length > 0 ? { images } : {}) })),
  imageUrl: (ws: string, name: string) => `${workspacePath(ws)}/images/${encodeURIComponent(name)}`,
  stop: (ws: string, agent: string) =>
    request(`${workspacePath(ws)}/agents/${encodeURIComponent(agent)}/stop`, undefined, { method: 'POST' }),
  reopenAgent: (ws: string, agent: string) =>
    request(`${workspacePath(ws)}/agents/${encodeURIComponent(agent)}/reopen`, Agent, { method: 'POST' }),
  closeAgent: (ws: string, agent: string) =>
    request<void>(`${workspacePath(ws)}/agents/${encodeURIComponent(agent)}/close`, undefined, { method: 'POST' }),
  archive: (ws: string) => request<void>(`${workspacePath(ws)}/archive`, undefined, { method: 'POST' }),
  restore: (ws: string) => request<void>(`${workspacePath(ws)}/restore`, undefined, { method: 'POST' }),
  setArtifactArchived: (ws: string, artifact: string, archived: boolean) =>
    request(`${workspacePath(ws)}/artifacts/${encodeURIComponent(artifact)}/${archived ? 'archive' : 'restore'}`, Artifact, { method: 'POST' }),
  version: (ws: string, artifact: string, version: VersionNumber) =>
    request(`${workspacePath(ws)}/artifacts/${encodeURIComponent(artifact)}/versions/${version}`, VersionResponse),
  saveAnswers: (ws: string, artifact: string, version: VersionNumber, answers: Answer[]) =>
    request(`${workspacePath(ws)}/artifacts/${encodeURIComponent(artifact)}/answers`, AnswerSet, withBody('PUT', { version, answers })),
  map: (ws: string) => request(`${workspacePath(ws)}/map`, MapState),
  answerPermission: (ws: string, agent: string, id: string, decision: PermissionDecision) =>
    request<void>(`${workspacePath(ws)}/agents/${encodeURIComponent(agent)}/permissions/${encodeURIComponent(id)}`, undefined, withBody('POST', { decision })),
  send: (ws: string, body: SendFeedbackRequest) => request(`${workspacePath(ws)}/send`, SendFeedbackResponse, withBody('POST', body)),
  /** Takes a held message or Send group back; a Send's answers are pending again. */
  cancelHeld: (ws: string, id: string) => request<void>(`${workspacePath(ws)}/held/${encodeURIComponent(id)}`, undefined, { method: 'DELETE' }),
  /** Stop and send now: the agent stops, and what was held for it goes at once. */
  /** What drums sent the agent, turn by turn, in labelled parts. */
  told: (ws: string, agent: string) => request(`${workspacePath(ws)}/agents/${encodeURIComponent(agent)}/told`, ToldTurns),
  switches: (ws: string) => request(`${workspacePath(ws)}/switches`, BlockSwitches),
  /** One per-turn block on or off in this workspace, from the next turn. */
  setSwitch: (ws: string, id: string, on: boolean) => request(`${workspacePath(ws)}/switches`, BlockSwitches, withBody('PUT', { id, on })),
  sendNow: (ws: string, agent: string) => request<void>(`${workspacePath(ws)}/agents/${encodeURIComponent(agent)}/send-now`, undefined, { method: 'POST' }),
  roles: () => request('/api/roles', RolePromptList),
  roleVersions: (role: string) => request(`${rolePath(role)}/versions`, RolePromptVersions),
  roleVersion: (role: string, version: number) => request(`${rolePath(role)}/versions/${version}`, RolePromptText),
  saveRole: (role: string, approach: string) => request(rolePath(role), RolePrompt, withBody('PUT', { approach })),
  resetRole: (role: string) => request(`${rolePath(role)}/reset`, RolePrompt, { method: 'POST' }),
  roleOptions: () => request('/api/roles/options', RoleOptions),
  /** Everything an agent of the role gets, previewed for a repo with or without a model. */
  roleAnatomy: (role: string, modelAware: boolean) => request(`${rolePath(role)}/anatomy?modelAware=${modelAware}`, PromptAnatomy),
  createRole: (body: CreateRoleRequest) => request('/api/roles', RolePrompt, withBody('POST', body)),
  saveRoleDefinition: (role: string, settings: CustomRoleSettings) => request(`${rolePath(role)}/definition`, RolePrompt, withBody('PUT', settings)),
  resetRoleDefinition: (role: string) => request(`${rolePath(role)}/definition/reset`, RolePrompt, { method: 'POST' }),
  deleteRole: (role: string) => request<void>(rolePath(role), undefined, { method: 'DELETE' }),
  strategies: () => request('/api/strategies', StrategyList),
  strategy: (id: string) => request(strategyPath(id), Strategy),
  createStrategy: (body: CreateStrategyRequest) => request('/api/strategies', Strategy, withBody('POST', body)),
  saveStrategy: (id: string, draft: StrategyDraft) => request(strategyPath(id), Strategy, withBody('PUT', draft)),
  deleteStrategy: (id: string) => request<void>(strategyPath(id), undefined, { method: 'DELETE' }),
  resetStrategy: (id: string) => request(`${strategyPath(id)}/reset`, Strategy, { method: 'POST' }),
  strategyVersion: (id: string, version: number) => request(`${strategyPath(id)}/versions/${version}`, StrategyVersion),
  /** One-off sessions: plain Claude Code sessions that belong to no workspace. */
  sessions: () => request('/api/sessions', SessionList),
  session: (id: string) => request(sessionPath(id), SessionDetail),
  /** `trust`: the user confirmed the folder. Without it an untrusted folder is refused with code `untrusted-folder`. */
  createSession: (folder: string, message?: string, trust = false) =>
    request('/api/sessions', OneOffSession, withBody('POST', { folder, ...(message ? { message } : {}), ...(trust ? { trust: true } : {}) })),
  updateSession: (id: string, change: UpdateSessionRequest) => request(sessionPath(id), OneOffSession, withBody('PATCH', change)),
  sendToSession: (id: string, text: string) => request(`${sessionPath(id)}/messages`, OneOffSession, withBody('POST', { text })),
  interruptSession: (id: string) => request<void>(`${sessionPath(id)}/interrupt`, undefined, { method: 'POST' }),
  answerSessionPermission: (id: string, requestId: string, decision: PermissionDecision) =>
    request<void>(`${sessionPath(id)}/permissions/${encodeURIComponent(requestId)}`, undefined, withBody('POST', { decision })),
  /** What waits for the user's eyes across all workspaces, newest first. */
  reviewShelf: () => request('/api/review-shelf', ReviewShelf),
  markSeen: (ws: string, artifact: string, version: VersionNumber) =>
    request<void>(`${workspacePath(ws)}/artifacts/${encodeURIComponent(artifact)}/seen`, undefined, withBody('POST', { version })),
  /** Quick picks for a new session's folder. */
  folders: () => request('/api/folders', FolderList),
  speech: () => request('/api/speech', SpeechStatus),
  /** The recording goes as it is, with its own type; Whisper answers with the text. */
  transcribe: (audio: Blob) => request('/api/speech/transcribe', TranscriptionResponse, { method: 'POST', headers: { 'content-type': audio.type }, body: audio }),
  /** The text read aloud by the server's TTS: the audio, as a blob of its own type. Only `speech-playback` calls this (rule r1). */
  speak: async (text: string, signal?: AbortSignal): Promise<Blob> => {
    const response = await fetch('/api/speech/speak', { ...withBody('POST', { text } satisfies SpeakRequest), signal });
    if (!response.ok) {
      const body = ApiErrorBody.safeParse(await response.json().catch(() => undefined));
      throw new ApiError(body.success ? body.data.error : `The server answered ${response.status}.`);
    }
    return response.blob();
  },
};
