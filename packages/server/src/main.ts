import { homedir } from 'node:os';
import { join } from 'node:path';
import { createArtifactKindRegistry, createEventBus, createRoleRegistry, createServices, roles as builtInRoles, createToolRegistry, createTurnCheckRegistry, type AgentBackend, type ClaudeCodeCli, type CodeReview, type Git, type RolePicker, type TerminalHost } from '@drums/core';
import { createClaudeBackend } from './adapters/claude/backend.js';
import { createClaudeRolePicker } from './adapters/claude/role-picker.js';
import { createClaudeCodeCli, resolveClaudeBinary } from './adapters/claude-code/cli.js';
import { createDyffleCodeReview } from './adapters/dyffle/code-review.js';
import { createFsCustomRoles, loadCustomRoles, loadRoleOverrides } from './adapters/fs-roles/custom-roles.js';
import { createFsRolePrompts } from './adapters/fs-roles/role-prompts.js';
import { createFsSessionStore } from './adapters/fs-store/sessions.js';
import { createFsStore } from './adapters/fs-store/store.js';
import { createFsStrategies } from './adapters/fs-strategies/strategies.js';
import { createLockfileDependencies } from './adapters/dependencies/lockfile.js';
import { createExecaGit } from './adapters/git/git.js';
import { loadNodePty } from './adapters/pty/node-pty.js';
import { createTerminalHost } from './adapters/pty/terminal-host.js';
import { createSystemClock } from './adapters/system/clock.js';
import { createConfigProjects } from './adapters/system/config-projects.js';
import { createFsDesignFiles } from './adapters/system/design-files.js';
import { createFsFolders } from './adapters/system/folders.js';
import { createUuidIds } from './adapters/system/ids.js';
import { createSystemTimers } from './adapters/system/timers.js';
import { createTts } from './adapters/tts/tts.js';
import { createWhisper } from './adapters/whisper/whisper.js';
import { loadConfig, type ConfigOverrides, type SpeechSettings } from './config.js';
import { createApp } from './http/app.js';
import { listen } from './http/listen.js';

export interface DrumsOptions extends ConfigOverrides {
  port: number;
  /** Defaults to loopback: there is no auth, and an agent backend sits behind the API. */
  host?: string;
  webRoot: string;
  /** Replaces the Claude backend; tests use it so they never reach the model. */
  agentBackend?: AgentBackend;
  /** Replaces the model call that picks roles; tests use it so they never reach the model. */
  rolePicker?: RolePicker;
  /** Replaces `gh`; tests use it so they never reach a remote. */
  /** Replace the adapters on git and dyffle. */
  git?: Git;
  codeReview?: CodeReview;
  /** Replace what one-off sessions run; tests use them so they never start Claude Code. */
  terminals?: TerminalHost;
  claudeCli?: ClaudeCodeCli;
}

export interface RunningDrums {
  url: string;
  stop(): Promise<void>;
}

const DEFAULT_HOST = '127.0.0.1';

/** The speech adapters for what is configured: dictation with a Whisper URL, reading aloud with a TTS URL. */
const speechDeps = (settings: SpeechSettings | undefined) => ({
  ...(settings?.whisperUrl ? { speech: createWhisper({ url: settings.whisperUrl, language: settings.language }) } : {}),
  ...(settings?.tts ? { synthesis: createTts(settings.tts) } : {}),
});

/** What drums starts when the role picker returns nothing usable (spec §4.4). */
const FIRST_ROLE = 'scoper';

/** The composition root: the one place that builds adapters, registries and services. */
export async function main(options: DrumsOptions): Promise<RunningDrums> {
  const { port, host = DEFAULT_HOST, webRoot, agentBackend, rolePicker, git, codeReview, terminals, claudeCli, ...overrides } = options;
  const config = loadConfig(overrides);
  // Resolved once. Without it drums still runs; one-off sessions show why they can't start.
  const claudeBinary = claudeCli ? undefined : await resolveClaudeBinary(config.claudePath);
  if (!claudeCli && !claudeBinary) console.warn(`drums: Claude Code not found${config.claudePath ? ` at ${config.claudePath}` : ' on PATH'}; one-off sessions can't start.`);
  const clock = createSystemClock();
  const ids = createUuidIds();
  const events = createEventBus();
  const tools = createToolRegistry();
  const artifactKinds = createArtifactKindRegistry();
  // Roles in <home>/roles/<id>/role.json. Ones made in Settings join the live registry; hand-written ones need a restart.
  // For a built-in id that file is an override of the code's definition.
  const builtIn = createRoleRegistry();
  const custom = await loadCustomRoles(config.home, { builtIn: builtIn.has, tool: tools.has, artifactKind: artifactKinds.has });
  const roleOverrides = await loadRoleOverrides(config.home, { builtIn: builtIn.original, tool: tools.has, artifactKind: artifactKinds.has });
  const roles = createRoleRegistry([...builtInRoles, ...custom]);
  for (const role of roleOverrides) roles.override(role);
  const mapToken = ids.next();
  /** Known once it listens. Nothing opens a code session before that. */
  let origin = '';
  const services = createServices({
    store: createFsStore(config.workspacesRoot),
    backend: agentBackend ?? createClaudeBackend({ model: config.models.agent }),
    events,
    clock,
    timers: createSystemTimers(),
    ids,
    roles,
    tools,
    artifactKinds,
    turnChecks: createTurnCheckRegistry(),
    // The key goes to the SDK's client and nowhere else. Without one, the picker runs on the machine's Claude Code login.
    rolePicker: rolePicker ?? createClaudeRolePicker({ model: config.models.rolePicker, apiKey: process.env.ANTHROPIC_API_KEY }),
    rolePrompts: createFsRolePrompts(config.home),
    customRoles: createFsCustomRoles(config.home),
    strategies: createFsStrategies(config.home),
    git: git ?? createExecaGit(),
    dependencies: createLockfileDependencies(),
    projects: createConfigProjects(config.projects),
    codeReview: codeReview ?? createDyffleCodeReview({ baseCacheDir: config.baseCacheDir }),
    designFiles: createFsDesignFiles(),
    viewerUrl: (workspace, repo) => `${origin}/map/${mapToken}/${workspace}/${repo}/`,
    firstRole: FIRST_ROLE,
    sessionGraceMs: config.sessionGraceMs,
    // One-off sessions belong to no workspace, so they live beside the workspaces, not among them.
    sessionStore: createFsSessionStore(join(config.home, 'sessions')),
    // Sessions work inside the user's home, in folders they trusted once; the configured repos are trusted already.
    folders: createFsFolders({ home: homedir(), trustFile: join(config.home, 'trusted-folders.json'), trusted: config.projects }),
    terminals: terminals ?? createTerminalHost({ spawn: await loadNodePty(), clock }),
    claudeCli: claudeCli ?? createClaudeCodeCli({ binary: claudeBinary, keepApiKey: config.sessionsUseApiKey }),
    maxParallel: config.orchestration.maxParallel,
    ...(config.orchestration.rolloverTokens ? { rolloverTokens: config.orchestration.rolloverTokens } : {}),
    ...(config.orchestration.ceilings ? { ceilings: config.orchestration.ceilings } : {}),
  });
  await services.agents.recover();
  await services.feedback.recover();
  await services.orchestrator.recover();
  await services.sessions.recover();

  const app = createApp({ clock, ids, mapToken, host, allowedHosts: config.allowedHosts, events, roles, tools, artifactKinds, services, projectFolders: config.projects, ...speechDeps(config.speech) }, { webRoot, host, allowedHosts: config.allowedHosts });
  const listening = await listen(app, port, host);
  origin = `http://${host}:${listening.port}`;
  return {
    url: `http://${host}:${listening.port}/`,
    async stop() {
      await services.close();
      await listening.close();
    },
  };
}
