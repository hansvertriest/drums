import { DEFAULT_STRATEGY, type CreateWorkspaceRequest, type WorkspaceId } from '@drums/protocol';
import { ref } from 'vue';
import { api } from '../api/client';
import { useWorkspaces } from '../stores/workspaces';

/** What a caller may say about the workspace; everything left out gets the defaults below. */
export interface LaunchRequest {
  /** Its first message. With one, an orchestrated workspace begins on it at once; without, it opens empty. */
  goal?: string;
  /** Its name. Without one, the start of the goal. */
  title?: string;
  repos?: CreateWorkspaceRequest['repos'];
  /** Only a branch the user typed; otherwise drums names it and keeps it unique. */
  branch?: string;
  /** One orchestrator takes the goal and delegates. On unless turned off. */
  orchestrated?: boolean;
  /** The strategy an orchestrated workspace runs, and so its autonomy. */
  strategy?: string;
}

/** What came of a launch: the workspace, when it was made, and the error, when a step failed. */
export interface LaunchResult {
  id?: WorkspaceId;
  error?: Error;
}

/** What a launch fills in when left out; the New workspace dialog shows these as its starting choices. */
export const LAUNCH_DEFAULTS = { orchestrated: true, strategy: DEFAULT_STRATEGY } as const;

const TITLE_MAX = 60;

/** A name from a goal: its first line, cut at a word near `TITLE_MAX` characters. */
export function titleFromGoal(goal: string): string {
  const line = goal.trim().split('\n')[0]!.trim();
  if (line.length <= TITLE_MAX) return line;
  const cut = line.slice(0, TITLE_MAX);
  const space = cut.lastIndexOf(' ');
  return `${(space > TITLE_MAX / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/**
 * @mechanic workspace-launch
 * @responsibility Create a workspace and begin it in one step, filling in the settings the caller leaves out.
 * @hides The defaults (orchestrated, `DEFAULT_STRATEGY`, autonomy left to the strategy, the branch left to drums), the steps create, open and begin, and that a step failing after create leaves the workspace made, with its id and the error returned.
 * @interface `launch({ goal?, title?, repos?, branch?, orchestrated?, strategy? })` → `{ id?, error? }`, with `launching` while it runs. It opens the new workspace itself, so the caller doesn't navigate; with an `id` and an `error`, the caller reports the error with `ui.report`, since tab 1 may show the workspace by then.
 * @dependsOn workspace
 * @rejected A new server 'launch' route: copies the create and begin logic the server already has.
 * @rejected The launch bar calling create and begin itself, which copies the New workspace dialog's defaults into a second place.
 */
export function useWorkspaceLaunch() {
  const workspaces = useWorkspaces();
  const launching = ref(false);

  const launch = async (request: LaunchRequest): Promise<LaunchResult> => {
    const goal = request.goal?.trim() || undefined;
    const title = request.title?.trim() || (goal ? titleFromGoal(goal) : undefined);
    if (!title) return { error: new Error('Give the workspace a name or a goal.') };
    const orchestrated = request.orchestrated ?? LAUNCH_DEFAULTS.orchestrated;
    const body: CreateWorkspaceRequest = {
      title,
      repos: request.repos ?? [],
      ...(request.branch?.trim() ? { branch: request.branch.trim() } : {}),
      ...(orchestrated ? { mode: 'orchestrated' as const, strategy: request.strategy ?? LAUNCH_DEFAULTS.strategy } : {}),
    };
    launching.value = true;
    let id: WorkspaceId | undefined;
    try {
      // The id is kept before anything else can fail, so every later failure still says which workspace was made,
      // and the caller doesn't make a second one on retry.
      id = (await api.createWorkspace(body)).workspace.id;
      await workspaces.refreshList();
      await workspaces.open(id);
      // Not orchestrated, or no goal yet: it waits, empty, for its first message or agent.
      if (goal && orchestrated) await workspaces.begin(goal);
      return { id };
    } catch (cause) {
      return { ...(id ? { id } : {}), error: cause instanceof Error ? cause : new Error(String(cause)) };
    } finally {
      launching.value = false;
    }
  };

  return { launch, launching };
}
