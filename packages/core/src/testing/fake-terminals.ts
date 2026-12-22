import type { TerminalServerFrame } from '@drums/protocol';
import type { ClaudeCodeCli, ClaudeStart, TranscriptFacts } from '../ports/claude-code-cli.js';
import type { TerminalClient, TerminalExit, TerminalHost, TerminalSpec } from '../ports/terminal-host.js';

interface FakeTerminal {
  spec: TerminalSpec;
  exited: (exit: TerminalExit) => void;
  clients: TerminalClient[];
  input: string[];
}

/**
 * A `TerminalHost` without processes: a test ends one with `exit(key, …)`, and `kill` ends it as a hang-up does,
 * a moment later. `failNext` makes the next start throw.
 */
export function createFakeTerminals(): TerminalHost & {
  started: Array<{ key: string; spec: TerminalSpec }>;
  killed: string[];
  failNext?: string;
  terminal(key: string): FakeTerminal | undefined;
  exit(key: string, exit: TerminalExit): void;
} {
  const terminals = new Map<string, FakeTerminal>();
  const fake = {
    started: [] as Array<{ key: string; spec: TerminalSpec }>,
    killed: [] as string[],
    failNext: undefined as string | undefined,
    terminal: (key: string) => terminals.get(key),
    exit(key: string, exit: TerminalExit) {
      const terminal = terminals.get(key);
      if (!terminal) return;
      terminals.delete(key);
      for (const client of terminal.clients) client.send({ type: 'exit', ...('code' in exit ? { code: exit.code } : { error: exit.error }) });
      terminal.exited(exit);
    },
    ensure(key: string, spec: TerminalSpec, exited: (exit: TerminalExit) => void) {
      if (terminals.has(key)) return false;
      if (fake.failNext) {
        const reason = fake.failNext;
        fake.failNext = undefined;
        throw new Error(reason);
      }
      terminals.set(key, { spec, exited, clients: [], input: [] });
      fake.started.push({ key, spec });
      return true;
    },
    attach(key: string, client: TerminalClient) {
      const terminal = terminals.get(key);
      if (!terminal) throw new Error(`No terminal runs for ${key}.`);
      client.send({ type: 'output', data: '', replay: true });
      client.send({ type: 'ready' });
      terminal.clients.push(client);
      return {
        input: (data: string) => void terminal.input.push(data),
        resize: () => undefined,
        detach: () => void terminal.clients.splice(terminal.clients.indexOf(client), 1),
      };
    },
    kill(key: string) {
      if (!terminals.has(key)) return;
      fake.killed.push(key);
      queueMicrotask(() => fake.exit(key, { code: 0, signal: 1 }));
    },
    running: (key: string) => terminals.has(key),
    pid: (key: string) => (terminals.has(key) ? fake.started.findIndex((s) => s.key === key) + 1000 : undefined),
    async killAll() {
      for (const key of terminals.keys()) fake.killed.push(key);
    },
  };
  return fake;
}

/** A followed transcript: a test tells its facts with `tell`, of another conversation to act out a `/clear`. */
interface FakeWatch {
  claudeSessionId: string;
  folder: string;
  pid: number | undefined;
  stopped: boolean;
  tell(facts: TranscriptFacts, of?: string): Promise<void>;
}

/**
 * A `ClaudeCodeCli` whose transcripts are the ids in `transcripts`. Its spec is `claude` with the arguments the real
 * one would give. `watches` has every transcript it was asked to follow; the last facts are told once more on stop, as the real one does.
 */
export function createFakeClaudeCli(): ClaudeCodeCli & { transcripts: Set<string>; missing: boolean; watches: FakeWatch[]; already?: TranscriptFacts } {
  const fake = {
    transcripts: new Set<string>(),
    missing: false,
    watches: [] as FakeWatch[],
    /** Facts a transcript already holds: told at once when it is followed, as the real one does at its first look. */
    already: undefined as TranscriptFacts | undefined,
    watch(claudeSessionId: string, folder: string, changed: (facts: TranscriptFacts, of: string) => Promise<void> | void, pid?: number) {
      let last: { facts: TranscriptFacts; of: string } | undefined;
      const watch: FakeWatch = {
        claudeSessionId,
        folder,
        pid,
        stopped: false,
        async tell(facts, of = last?.of ?? claudeSessionId) {
          if (watch.stopped) return;
          last = { facts, of };
          await changed(facts, of);
        },
      };
      fake.watches.push(watch);
      if (fake.already) void watch.tell(fake.already).catch(() => undefined);
      return {
        async stop() {
          if (watch.stopped) return;
          watch.stopped = true;
          if (last) await Promise.resolve(changed(last.facts, last.of)).catch(() => undefined);
        },
      };
    },
    spawnSpec({ claudeSessionId, folder, resume, first }: ClaudeStart): TerminalSpec {
      if (fake.missing) throw new Error('Claude Code was not found.');
      const args = resume ? ['--resume', claudeSessionId] : ['--session-id', claudeSessionId, ...(first !== undefined ? [first] : [])];
      return { file: '/bin/claude', args, cwd: folder, env: {} };
    },
    hasTranscript: async (claudeSessionId: string) => fake.transcripts.has(claudeSessionId),
  };
  return fake;
}

/** A client that keeps what it is sent. */
export const recordingClient = () => {
  const frames: TerminalServerFrame[] = [];
  return { frames, send: (frame: TerminalServerFrame) => void frames.push(frame) };
};
