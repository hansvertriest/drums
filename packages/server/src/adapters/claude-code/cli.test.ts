import { chmod, mkdir, mkdtemp, realpath, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createClaudeCodeCli, projectDirName, resolveClaudeBinary } from './cli.js';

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
});
