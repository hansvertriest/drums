import type { RoleId } from '@drums/protocol';

export interface RoleCandidate {
  id: RoleId;
  summary: string;
}

export interface RolePick {
  role: RoleId;
  instruction: string;
}

export interface RolePickRequest {
  /** The workspace's goal; for Add agent, what the new agent should do. */
  goal: string;
  /** Add agent: where the workspace stands. */
  overview?: string;
  candidates: RoleCandidate[];
  hasRepos: boolean;
  /** Add agent: pick exactly one. */
  exactlyOne?: boolean;
  /** Also choose the strategy that fits the goal best, from these. */
  strategies?: Array<{ id: string; whenToUse: string }>;
}

export interface RolePickAnswer {
  picks: RolePick[];
  /** New workspace: a short name for the work, to show instead of the goal. */
  title?: string | undefined;
  /** One of the request's `strategies`, when asked. */
  strategy?: string | undefined;
}

export interface RolePicker {
  /**
   * Chooses from `candidates`. May return nothing, and rejects if it can't answer in reasonable
   * time: a hung call must end here, because creating a workspace waits for it.
   */
  pick(request: RolePickRequest): Promise<RolePickAnswer>;
}
