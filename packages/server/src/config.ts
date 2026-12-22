import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { z } from 'zod';

/** `config.json` in the drums home. Everything is optional. */
const ConfigFile = z.object({
  /** The repos a workspace can attach, as paths. Their folder names are what the user sees. */
  projects: z.array(z.string().min(1)).optional(),
  workspacesRoot: z.string().min(1).optional(),
  /** The Claude Code binary one-off sessions run. Without it, the first `claude` on PATH. */
  claudePath: z.string().min(1).optional(),
  /**
   * Hand drums' `ANTHROPIC_API_KEY` on to the Claude Code that one-off sessions run, so they bill the API. Off: the
   * CLI uses the user's own Claude login.
   */
  sessionsUseApiKey: z.boolean().optional(),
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
  /** Speech: each service is optional. Without a Whisper server the mic button stays hidden; without a TTS server replies aren't read aloud. */
  speech: z
    .object({
      /** Dictation: a whisper.cpp `whisper-server`. */
      whisperUrl: z.url({ protocol: /^https?$/ }).optional(),
      /** What Whisper listens for: a code such as `nl` or `en`, or `auto` to detect it. whisper-server's own default is English. */
      language: z.string().trim().min(1).optional(),
      /** Reading aloud: an OpenAI-compatible TTS server, such as Kokoro-FastAPI or Piper, that serves `/v1/audio/speech`. */
      ttsUrl: z.url({ protocol: /^https?$/ }).optional(),
      ttsModel: z.string().trim().min(1).optional(),
      ttsVoice: z.string().trim().min(1).optional(),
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
  /** Where dictation and reading aloud go, if anywhere: absent when neither is configured. */
  speech?: SpeechSettings;
  /** The Claude Code binary one-off sessions run, as configured (`DRUMS_CLAUDE_PATH`, else `claudePath`). Absent: found on PATH. */
  claudePath?: string;
  /** One-off sessions get drums' `ANTHROPIC_API_KEY` (`DRUMS_SESSIONS_USE_API_KEY=1`, else `sessionsUseApiKey`). Off by default. */
  sessionsUseApiKey: boolean;
}

/**
 * @entity speech-settings
 * @holds Server configuration for speech: the Whisper URL and language for dictation, and the TTS URL, model and voice for reading aloud.
 * @invariant Each service is optional and reported available only when configured; no cloud TTS.
 */
export interface SpeechSettings {
  whisperUrl?: string;
  language: string;
  /** With a TTS URL come its model and voice, defaulted for Kokoro. */
  tts?: { url: string; model: string; voice: string };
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

/** A speech server's URL from the environment: ignored unless it is an http(s) URL. */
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
/** Kokoro-FastAPI's model and its default voice. */
const DEFAULT_TTS_MODEL = 'kokoro';
const DEFAULT_TTS_VOICE = 'af_heart';

function speechOf(file: z.infer<typeof ConfigFile>['speech'], env: Env): { speech?: SpeechSettings } {
  const whisperUrl = httpUrl(env.DRUMS_WHISPER_URL) ?? file?.whisperUrl;
  const ttsUrl = httpUrl(env.DRUMS_TTS_URL) ?? file?.ttsUrl;
  if (!whisperUrl && !ttsUrl) return {};
  return {
    speech: {
      ...(whisperUrl ? { whisperUrl } : {}),
      language: file?.language ?? DEFAULT_SPEECH_LANGUAGE,
      ...(ttsUrl ? { tts: { url: ttsUrl, model: file?.ttsModel ?? DEFAULT_TTS_MODEL, voice: file?.ttsVoice ?? DEFAULT_TTS_VOICE } } : {}),
    },
  };
}

const claudePathOf = (path: string | undefined): { claudePath?: string } => (path ? { claudePath: resolve(path) } : {});

/** Options win over the environment (`DRUMS_HOME`, `DRUMS_WORKSPACES_ROOT`, `DRUMS_AGENT_MODEL`, `DRUMS_ROLE_PICKER_MODEL`, `DRUMS_MAX_PARALLEL`, `DRUMS_WHISPER_URL`, `DRUMS_TTS_URL`, `DRUMS_CLAUDE_PATH`), which wins over the file. */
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
    ...speechOf(file.speech, env),
    ...claudePathOf(env.DRUMS_CLAUDE_PATH?.trim() || file.claudePath),
    sessionsUseApiKey: env.DRUMS_SESSIONS_USE_API_KEY !== undefined ? env.DRUMS_SESSIONS_USE_API_KEY === '1' : (file.sessionsUseApiKey ?? false),
  };
}
