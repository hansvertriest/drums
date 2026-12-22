/**
 * @mechanic claude-code-cli
 * @responsibility Own every convention of the installed Claude Code CLI that drums relies on: which binary runs, with which arguments, and what its transcript on disk says.
 * @hides A server adapter behind a core port. Hides resolving the binary once at startup (the configured `claudePath` if set, else the first `claude` on the server's PATH, made real with realpath and checked to be an executable file), the arguments (`--session-id <uuid>` for a new conversation, `--resume <uuid>` for an existing one, the first message as one argument), the environment the CLI gets (the server's, less Claude Code's own nesting markers, `NODE_OPTIONS`, `npm_*`, `INIT_CWD`, `DRUMS_*` and, unless `sessionsUseApiKey` is set, `ANTHROPIC_API_KEY`, so the CLI uses the user's own login), and where its transcript lies (`~/.claude/projects/<folder with every non-alphanumeric character turned into ->/<uuid>.jsonl`, else found by uuid), and reading it (`transcript.ts`): polled once a second from the last offset, tokens summed once per model call from `assistant` lines' `message.usage`, dollars from the last `cost-state` line's `totalCostUSD`, the first prompt for the title, timestamps for last-active, and working or idle from the last `user` or `assistant` line of the main conversation (a prompt or tool results: working; an assistant message whose `stop_reason` ends the turn, or the "[Request interrupted" note: idle; any other assistant message: working; slash-command, meta and sidechain lines change nothing; a permission prompt shows as working). Unknown or broken lines are skipped, never fatal. Also hides following a running process from one conversation to the next: Claude Code moves to a new session id and transcript on `/clear` (the new transcript starts with a `derived-from` line, and its `cost-state` starts again from 0) and to another conversation's on an in-terminal `/resume` (no link at all), and its own record `sessions/<pid>.json` always names the id it runs now; so with the pid, the watch reads that record on every poll and moves to the transcript it names, after one last look at the old one.
 * @interface Port `ClaudeCodeCli`: `spawnSpec({ claudeSessionId, folder, resume, first? })` gives a spawn spec for terminal-host, or throws when no binary was found; `hasTranscript(claudeSessionId, folder)` tells a resume from a start; `watch(claudeSessionId, folder, changed, pid?)` tells the transcript's `TranscriptFacts` (tokens, turns, dollars if any, first prompt, last-active, working or idle) with the id of the conversation they are of, as they change (again when `changed` rejects), at most about once a second, from a file that may not exist yet, until `stop()` (one last look, then silence). `resolveClaudeBinary` runs once at startup.
 * @dependsOn claude-transcript
 * @rejected Splitting launching and transcript reading into two adapters: both encode the same external contract and break together. Also rejected: reading the CLI's output stream for status and cost, which means parsing escape sequences that change with every UI tweak.
 * @invariant The spec always names the resolved binary. No shell, and no command from the user, is ever run.
 */
import { access, constants, readdir, readFile, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';
import type { ClaudeCodeCli } from '@drums/core';
import { followTranscript, TRANSCRIPT_POLL_MS } from './transcript.js';

type Env = Record<string, string | undefined>;

/**
 * What the CLI must not inherit from the server:
 * - what Claude Code sets for its own children: a CLI that sees them thinks it runs inside another one;
 * - what npm and Node set for drums (`npm_*`, `INIT_CWD`, `NODE_OPTIONS`): Claude Code is a Node program too, and an
 *   `--inspect` or a heap size meant for drums would change it;
 * - drums' own settings (`DRUMS_*`).
 */
const DROPPED = ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_SSE_PORT', 'NODE_OPTIONS', 'INIT_CWD'];
const DROPPED_PREFIXES = ['npm_', 'DRUMS_'];
/** drums' key for its own agents: with it, the CLI would bill the API instead of using the user's Claude login. */
const API_KEY = 'ANTHROPIC_API_KEY';

/** The environment the CLI runs with: the server's, less what belongs to drums, with a 256-colour terminal. */
export function sessionEnv(env: Env, { keepApiKey = false } = {}): Record<string, string> {
  const next: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined || DROPPED.includes(key)) continue;
    if (DROPPED_PREFIXES.some((prefix) => key.toLowerCase().startsWith(prefix.toLowerCase()))) continue;
    if (key === API_KEY && !keepApiKey) continue;
    next[key] = value;
  }
  return { ...next, TERM: 'xterm-256color', COLORTERM: 'truecolor' };
}

const isExecutableFile = async (path: string) => {
  const info = await stat(path).catch(() => undefined);
  if (!info?.isFile()) return false;
  return access(path, constants.X_OK).then(
    () => true,
    () => false,
  );
};

/**
 * The real path of the `claude` binary: `configured` if given (no fallback when it is wrong), else the first
 * executable `claude` on PATH. Nothing when there is none.
 */
export async function resolveClaudeBinary(configured: string | undefined, env: Env = process.env): Promise<string | undefined> {
  const candidates = configured ? [configured] : (env.PATH ?? '').split(delimiter).flatMap((dir) => (isAbsolute(dir) ? [join(dir, 'claude')] : []));
  for (const candidate of candidates) {
    const real = await realpath(candidate).catch(() => undefined);
    if (real && (await isExecutableFile(real))) return real;
  }
  return undefined;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The conversation a running Claude Code process carries on now, from the record it keeps of itself in
 * `sessions/<pid>.json`: its `sessionId` changes on `/clear` and on an in-terminal `/resume`, and the file goes when
 * the process ends. Nothing when there is no such record, or it doesn't hold a uuid for this pid.
 */
export async function conversationOf(claudeHome: string, pid: number): Promise<string | undefined> {
  try {
    const parsed: unknown = JSON.parse(await readFile(join(claudeHome, 'sessions', `${pid}.json`), 'utf8'));
    if (typeof parsed !== 'object' || parsed === null) return undefined;
    const { pid: owner, sessionId } = parsed as Record<string, unknown>;
    return owner === pid && typeof sessionId === 'string' && UUID.test(sessionId) ? sessionId : undefined;
  } catch {
    return undefined;
  }
}

/** Claude Code's project folder name for a working folder. */
export const projectDirName = (folder: string) => folder.replace(/[^A-Za-z0-9]/g, '-');

export interface ClaudeCodeCliOptions {
  /** From `resolveClaudeBinary`: nothing means every start is refused. */
  binary: string | undefined;
  /** The server's environment, which the CLI inherits less what belongs to drums (`sessionEnv`). */
  env?: Env;
  /** Pass `ANTHROPIC_API_KEY` on: only when the user configured it so (`sessionsUseApiKey`). */
  keepApiKey?: boolean;
  /** Where Claude Code keeps its state: `CLAUDE_CONFIG_DIR`, else `~/.claude`. */
  configDir?: string;
  /** How often a followed transcript is looked at. */
  pollMs?: number;
}

/** While the transcript isn't where its folder says, every this many looks search all project folders for it. */
const SEARCH_EVERY = 5;

export function createClaudeCodeCli({ binary, env = process.env, keepApiKey = false, configDir, pollMs = TRANSCRIPT_POLL_MS }: ClaudeCodeCliOptions): ClaudeCodeCli {
  const claudeHome = configDir ?? env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude');
  const projects = join(claudeHome, 'projects');
  const exists = (path: string) => stat(path).then(
    (info) => info.isFile(),
    () => false,
  );

  /** The transcript's path: where its folder says, else wherever a project folder has the uuid. */
  const transcriptOf = async (claudeSessionId: string, folder: string, search = true) => {
    const file = `${claudeSessionId}.jsonl`;
    const direct = join(projects, projectDirName(folder), file);
    if (await exists(direct)) return direct;
    // Claude Code shortens long folder names in ways of its own: the uuid alone finds it then.
    if (!search) return undefined;
    const dirs = await readdir(projects).catch(() => [] as string[]);
    for (const dir of dirs) if (await exists(join(projects, dir, file))) return join(projects, dir, file);
    return undefined;
  };

  return {
    spawnSpec({ claudeSessionId, folder, resume, first }) {
      if (!binary) throw new Error('Claude Code was not found. Install it, or set `claudePath` in config.json, and restart drums.');
      const args = resume ? ['--resume', claudeSessionId] : ['--session-id', claudeSessionId];
      // One argument, whatever it holds; `--` keeps one that starts with a dash from reading as an option.
      if (first !== undefined && !resume) args.push(...(first.startsWith('-') ? ['--', first] : [first]));
      return { file: binary, args, cwd: folder, env: sessionEnv(env, { keepApiKey }) };
    },

    hasTranscript: async (claudeSessionId, folder) => (await transcriptOf(claudeSessionId, folder)) !== undefined,

    watch(claudeSessionId, folder, changed, pid) {
      const followOne = (id: string) => {
        let looks = 0;
        return followTranscript(() => transcriptOf(id, folder, looks++ % SEARCH_EVERY === 0), (facts) => changed(facts, id), { pollMs });
      };
      let current = claudeSessionId;
      let inner = followOne(current);
      if (pid === undefined) return inner;

      let stopped = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      /** Moves to the conversation the process runs now: one last look at the old one first, so its facts come before the new one's. */
      const check = async () => {
        const id = await conversationOf(claudeHome, pid);
        if (!id || id === current || stopped) return;
        const before = inner;
        current = id;
        await before.stop();
        if (!stopped) inner = followOne(id);
      };
      let checking: Promise<void> = Promise.resolve();
      const loop = () => {
        checking = check()
          .catch(() => undefined)
          .finally(() => {
            if (stopped) return;
            timer = setTimeout(loop, pollMs);
            timer.unref?.();
          });
      };
      loop();
      return {
        async stop() {
          if (stopped) return;
          stopped = true;
          clearTimeout(timer);
          await checking;
          await inner.stop();
        },
      };
    },
  };
}
