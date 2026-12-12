import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { z } from 'zod';

/** `config.json` in the drums home. Everything is optional. */
const ConfigFile = z.object({
  /** The repos a workspace can attach, as paths. Their folder names are what the user sees. */
  projects: z.array(z.string().min(1)).optional(),
  workspacesRoot: z.string().min(1).optional(),
  models: z.object({ agent: z.string().min(1).optional(), rolePicker: z.string().min(1).optional() }).optional(),
  /** How long a workspace's code sessions outlast the last reason to keep them. */
  sessionGraceMs: z.number().int().nonnegative().optional(),
  orchestration: z
    .object({
      maxParallel: z.number().int().positive().optional(),
      rolloverTokens: z.number().int().positive().optional(),
      /** Model calls a task's turn may make, per size. */
      ceilings: z.object({ S: z.number().int().positive(), M: z.number().int().positive(), L: z.number().int().positive() }).optional(),
    })
    .optional(),
  /** Dictation: a whisper.cpp `whisper-server`. Without it, the mic button stays hidden. */
  speech: z
    .object({
      whisperUrl: z.url({ protocol: /^https?$/ }),
      /** What Whisper listens for: a code such as `nl` or `en`, or `auto` to detect it. whisper-server's own default is English. */
      language: z.string().trim().min(1).optional(),
    })
    .optional(),
});

const DEFAULT_MODEL = 'claude-opus-5-5';
/** Long enough for a reload, a switch to another workspace and back, or a short loss of the connection. */
const DEFAULT_SESSION_GRACE_MS = 60_000;
/** Enough to work in parallel, few enough to follow. */
const DEFAULT_MAX_PARALLEL = 3;

export interface DrumsConfig {
  home: string;
  workspacesRoot: string;
  projects: string[];
  /** One folder for all worktrees' base indexes, so those of one commit share theirs. */
  baseCacheDir: string;
  models: { agent: string; rolePicker: string };
  sessionGraceMs: number;
  /** How many delegated tasks may run at once per workspace. */
  /** How many delegated tasks may run at once per workspace, and the context size at which the orchestrator starts fresh. */
  orchestration: { maxParallel: number; rolloverTokens?: number; ceilings?: { S: number; M: number; L: number } };
  /** Extra hostnames the server answers to, for a proxy in front of it. */
  allowedHosts: string[];
  /** Where dictation goes, if anywhere. */
  speech?: { whisperUrl: string; language: string };
}

export interface ConfigOverrides {
  home?: string;
  workspacesRoot?: string;
  sessionGraceMs?: number;
}

type Env = Record<string, string | undefined>;

function readConfigFile(path: string): z.infer<typeof ConfigFile> {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw error;
  }
  const parsed = ConfigFile.safeParse(JSON.parse(text));
  if (!parsed.success) throw new Error(`${path} is not valid: ${parsed.error.message}`);
  return parsed.data;
}

/** A count from the environment: ignored unless it is a positive whole number. */
const positiveInt = (value: string | undefined) => {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : undefined;
};

/** A Whisper URL from the environment: ignored unless it is an http(s) URL. */
const httpUrl = (value: string | undefined) => {
  if (!value?.trim()) return undefined;
  try {
    const url = new URL(value.trim());
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : undefined;
  } catch {
    return undefined;
  }
};

const DEFAULT_SPEECH_LANGUAGE = 'auto';
const speechOf = (whisperUrl: string | undefined, language = DEFAULT_SPEECH_LANGUAGE) => (whisperUrl ? { speech: { whisperUrl, language } } : {});

/** Options win over the environment (`DRUMS_HOME`, `DRUMS_WORKSPACES_ROOT`, `DRUMS_AGENT_MODEL`, `DRUMS_ROLE_PICKER_MODEL`, `DRUMS_MAX_PARALLEL`, `DRUMS_WHISPER_URL`), which wins over the file. */
export function loadConfig(overrides: ConfigOverrides = {}, env: Env = process.env): DrumsConfig {
  const home = resolve(overrides.home ?? env.DRUMS_HOME ?? join(homedir(), '.drums'));
  const file = readConfigFile(join(home, 'config.json'));
  return {
    home,
    workspacesRoot: resolve(overrides.workspacesRoot ?? env.DRUMS_WORKSPACES_ROOT ?? file.workspacesRoot ?? join(home, 'workspaces')),
    projects: (file.projects ?? []).map((path) => resolve(path)),
    baseCacheDir: join(home, 'dyffle-base'),
    models: {
      agent: env.DRUMS_AGENT_MODEL ?? file.models?.agent ?? DEFAULT_MODEL,
      rolePicker: env.DRUMS_ROLE_PICKER_MODEL ?? file.models?.rolePicker ?? DEFAULT_MODEL,
    },
    sessionGraceMs: overrides.sessionGraceMs ?? file.sessionGraceMs ?? DEFAULT_SESSION_GRACE_MS,
    orchestration: {
      maxParallel: positiveInt(env.DRUMS_MAX_PARALLEL) ?? file.orchestration?.maxParallel ?? DEFAULT_MAX_PARALLEL,
      ...(file.orchestration?.rolloverTokens ? { rolloverTokens: file.orchestration.rolloverTokens } : {}),
      ...(file.orchestration?.ceilings ? { ceilings: file.orchestration.ceilings } : {}),
    },
    allowedHosts: (env.DRUMS_ALLOWED_HOSTS ?? '').split(',').flatMap((host) => host.trim().toLowerCase() || []),
    ...speechOf(httpUrl(env.DRUMS_WHISPER_URL) ?? file.speech?.whisperUrl, file.speech?.language),
  };
}
