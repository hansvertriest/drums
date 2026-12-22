import { chmod, mkdir, mkdtemp, realpath, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { TranscriptFacts } from '@drums/core';
import { conversationOf, createClaudeCodeCli, projectDirName, resolveClaudeBinary } from './cli.js';

const temp = async () => realpath(await mkdtemp(join(tmpdir(), 'drums-cli-')));

async function fakeBinary() {
  const root = await temp();
  const versions = join(root, 'versions');
  const bin = join(root, 'bin');
  await mkdir(versions);
  await mkdir(bin);
  const real = join(versions, '2.1.0');
  await writeFile(real, '#!/bin/sh\n');
  await chmod(real, 0o755);
  await symlink(real, join(bin, 'claude'));
  return { root, real, bin };
}

describe('claude-code-cli', () => {
  it('finds claude on PATH and takes its real path', async () => {
    const { real, bin } = await fakeBinary();
    expect(await resolveClaudeBinary(undefined, { PATH: ['relative', '/nowhere', bin].join(':') })).toBe(real);
    expect(await resolveClaudeBinary(undefined, { PATH: '/nowhere' })).toBeUndefined();
  });

  it('takes the configured path over PATH, and refuses one that is missing or not executable', async () => {
    const { real, root, bin } = await fakeBinary();
    expect(await resolveClaudeBinary(join(bin, 'claude'), { PATH: '' })).toBe(real);
    expect(await resolveClaudeBinary(join(root, 'missing'), { PATH: bin })).toBeUndefined();
    const plain = join(root, 'plain');
    await writeFile(plain, '');
    expect(await resolveClaudeBinary(plain, {})).toBeUndefined();
    expect(await resolveClaudeBinary(root, {})).toBeUndefined();
  });

  it('starts a new conversation under its id, with the first message as one argument', () => {
    const cli = createClaudeCodeCli({ binary: '/opt/claude', env: { PATH: '/bin', CLAUDECODE: '1', HOME: '/home/me' } });
    const spec = cli.spawnSpec({ claudeSessionId: 'u1', folder: '/code/app', resume: false, first: 'Fix it; rm -rf $HOME' });
    expect(spec).toEqual({
      file: '/opt/claude',
      args: ['--session-id', 'u1', 'Fix it; rm -rf $HOME'],
      cwd: '/code/app',
      env: { PATH: '/bin', HOME: '/home/me', TERM: 'xterm-256color', COLORTERM: 'truecolor' },
    });
    expect(cli.spawnSpec({ claudeSessionId: 'u1', folder: '/code/app', resume: false, first: '--help me' }).args).toEqual(['--session-id', 'u1', '--', '--help me']);
  });

  it('gives the CLI the server’s environment without what belongs to drums, npm or Node, nor the API key', () => {
    const env = {
      PATH: '/bin',
      HOME: '/home/me',
      ANTHROPIC_API_KEY: 'sk-drums',
      NODE_OPTIONS: '--inspect',
      npm_lifecycle_event: 'drums',
      npm_config_cache: '/x',
      NPM_CONFIG_PREFIX: '/y',
      INIT_CWD: '/code/drums',
      DRUMS_HOME: '/home/me/.drums',
      CLAUDE_CODE_ENTRYPOINT: 'cli',
      CLAUDE_CONFIG_DIR: '/home/me/.claude-work',
    };
    const spec = createClaudeCodeCli({ binary: '/opt/claude', env }).spawnSpec({ claudeSessionId: 'u1', folder: '/code/app', resume: false });
    expect(spec.env).toEqual({ PATH: '/bin', HOME: '/home/me', CLAUDE_CONFIG_DIR: '/home/me/.claude-work', TERM: 'xterm-256color', COLORTERM: 'truecolor' });
    const keeping = createClaudeCodeCli({ binary: '/opt/claude', env, keepApiKey: true }).spawnSpec({ claudeSessionId: 'u1', folder: '/code/app', resume: false });
    expect(keeping.env.ANTHROPIC_API_KEY).toBe('sk-drums');
  });

  it('resumes by id, without the first message', () => {
    const cli = createClaudeCodeCli({ binary: '/opt/claude', env: {} });
    expect(cli.spawnSpec({ claudeSessionId: 'u1', folder: '/code/app', resume: true, first: 'again' }).args).toEqual(['--resume', 'u1']);
  });

  it('refuses to build a command without a binary', () => {
    const cli = createClaudeCodeCli({ binary: undefined, env: {} });
    expect(() => cli.spawnSpec({ claudeSessionId: 'u1', folder: '/code/app', resume: false })).toThrow(/not found/);
  });

  it('finds the transcript in the folder’s project directory, or by its id alone', async () => {
    const configDir = await temp();
    const cli = createClaudeCodeCli({ binary: '/opt/claude', env: {}, configDir });
    expect(projectDirName('/Users/me/.drums/my_app')).toBe('-Users-me--drums-my-app');
    expect(await cli.hasTranscript('u1', '/Users/me/app')).toBe(false);
    await mkdir(join(configDir, 'projects', '-Users-me-app'), { recursive: true });
    await writeFile(join(configDir, 'projects', '-Users-me-app', 'u1.jsonl'), '{}\n');
    expect(await cli.hasTranscript('u1', '/Users/me/app')).toBe(true);
    await mkdir(join(configDir, 'projects', 'shortened-abc123'));
    await writeFile(join(configDir, 'projects', 'shortened-abc123', 'u2.jsonl'), '{}\n');
    expect(await cli.hasTranscript('u2', '/Users/me/a/very/long/path')).toBe(true);
    expect(await cli.hasTranscript('u3', '/Users/me/app')).toBe(false);
  });

  describe('following a running process from one conversation to the next', () => {
    const first = '11111111-1111-4111-8111-111111111111';
    const second = '22222222-2222-4222-8222-222222222222';
    const prompt = (text: string) => `${JSON.stringify({ type: 'user', message: { role: 'user', content: text }, timestamp: '2026-12-22T08:00:00.000Z' })}\n`;
    const settle = () => new Promise((resolve) => setTimeout(resolve, 40));

    it('reads the conversation a process runs from its own record, and nothing that isn’t one', async () => {
      const home = await temp();
      await mkdir(join(home, 'sessions'));
      expect(await conversationOf(home, 42)).toBeUndefined();
      await writeFile(join(home, 'sessions', '42.json'), JSON.stringify({ pid: 42, sessionId: first }));
      expect(await conversationOf(home, 42)).toBe(first);
      await writeFile(join(home, 'sessions', '43.json'), JSON.stringify({ pid: 99, sessionId: first }));
      expect(await conversationOf(home, 43)).toBeUndefined();
      await writeFile(join(home, 'sessions', '44.json'), JSON.stringify({ pid: 44, sessionId: '../../etc' }));
      expect(await conversationOf(home, 44)).toBeUndefined();
      await writeFile(join(home, 'sessions', '45.json'), 'not json');
      expect(await conversationOf(home, 45)).toBeUndefined();
    });

    it('moves to the new transcript after /clear, after one last look at the old one', async () => {
      const configDir = await temp();
      const project = join(configDir, 'projects', '-Users-me-app');
      await mkdir(project, { recursive: true });
      await mkdir(join(configDir, 'sessions'));
      await writeFile(join(project, `${first}.jsonl`), prompt('before the clear'));
      await writeFile(join(configDir, 'sessions', '7.json'), JSON.stringify({ pid: 7, sessionId: first }));
      const cli = createClaudeCodeCli({ binary: '/opt/claude', env: {}, configDir, pollMs: 5 });
      const told: Array<{ of: string; facts: TranscriptFacts }> = [];
      const watch = cli.watch(first, '/Users/me/app', (facts, of) => void told.push({ of, facts }), 7);
      await settle();
      expect(told.at(-1)).toMatchObject({ of: first, facts: { turns: 1, firstPrompt: 'before the clear' } });

      // What /clear does: a new transcript, and the process's record names it.
      await writeFile(join(project, `${second}.jsonl`), JSON.stringify({ type: 'derived-from', sessions: [{ id: first, via: 'clear' }] }) + '\n' + prompt('after the clear'));
      await writeFile(join(configDir, 'sessions', '7.json'), JSON.stringify({ pid: 7, sessionId: second }));
      await settle();
      await watch.stop();
      expect(told.at(-1)).toMatchObject({ of: second, facts: { turns: 1, firstPrompt: 'after the clear' } });
      const ofs = told.map((t) => t.of);
      expect(ofs.indexOf(second)).toBeGreaterThan(ofs.lastIndexOf(first));
    });

    it('stays on its conversation without a pid', async () => {
      const configDir = await temp();
      const cli = createClaudeCodeCli({ binary: '/opt/claude', env: {}, configDir, pollMs: 5 });
      const told: string[] = [];
      const project = join(configDir, 'projects', '-Users-me-app');
      await mkdir(project, { recursive: true });
      await writeFile(join(project, `${first}.jsonl`), prompt('hello'));
      const watch = cli.watch(first, '/Users/me/app', (_facts, of) => void told.push(of));
      await watch.stop();
      expect(new Set(told)).toEqual(new Set([first]));
    });
  });
});
