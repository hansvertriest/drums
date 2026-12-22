import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from './config.js';

let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'drums-config-'));
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

describe('loadConfig', () => {
  it('needs no file', () => {
    const config = loadConfig({ home }, {});
    expect(config.workspacesRoot).toBe(join(config.home, 'workspaces'));
    expect(config.models.agent).toBeTruthy();
  });

  it('takes the workspaces root and model from the file', () => {
    writeFileSync(join(home, 'config.json'), JSON.stringify({ workspacesRoot: '/w', models: { agent: 'm' } }));
    expect(loadConfig({ home }, {})).toMatchObject({ workspacesRoot: '/w', models: { agent: 'm' } });
  });

  it('keeps the role picker\'s model and the grace period in config, with defaults', () => {
    expect(loadConfig({ home }, {})).toMatchObject({ models: { rolePicker: 'claude-opus-5-5' }, sessionGraceMs: 60_000 });
    writeFileSync(join(home, 'config.json'), JSON.stringify({ models: { rolePicker: 'file-model' }, sessionGraceMs: 5 }));
    expect(loadConfig({ home }, {})).toMatchObject({ models: { rolePicker: 'file-model' }, sessionGraceMs: 5 });
    expect(loadConfig({ home }, { DRUMS_ROLE_PICKER_MODEL: 'env-model' }).models.rolePicker).toBe('env-model');
  });

  it('takes how many tasks run at once from the environment, then the file, else 3', () => {
    expect(loadConfig({ home }, {}).orchestration.maxParallel).toBe(3);
    writeFileSync(join(home, 'config.json'), JSON.stringify({ orchestration: { maxParallel: 5 } }));
    expect(loadConfig({ home }, {}).orchestration.maxParallel).toBe(5);
    expect(loadConfig({ home }, { DRUMS_MAX_PARALLEL: '2' }).orchestration.maxParallel).toBe(2);
    expect(loadConfig({ home }, { DRUMS_MAX_PARALLEL: 'lots' }).orchestration.maxParallel).toBe(5);
  });

  it('has no speech unless a Whisper URL is configured, and the environment wins over the file', () => {
    expect(loadConfig({ home }, {}).speech).toBeUndefined();
    writeFileSync(join(home, 'config.json'), JSON.stringify({ speech: { whisperUrl: 'http://127.0.0.1:8080' } }));
    expect(loadConfig({ home }, {}).speech).toEqual({ whisperUrl: 'http://127.0.0.1:8080', language: 'auto' });
    expect(loadConfig({ home }, { DRUMS_WHISPER_URL: 'http://mac.local:9000/' }).speech).toEqual({ whisperUrl: 'http://mac.local:9000/', language: 'auto' });
    expect(loadConfig({ home }, { DRUMS_WHISPER_URL: 'not a url' }).speech).toEqual({ whisperUrl: 'http://127.0.0.1:8080', language: 'auto' });
  });

  it('takes the Claude Code binary from DRUMS_CLAUDE_PATH, then the file, else leaves it to PATH', () => {
    expect(loadConfig({ home }, {}).claudePath).toBeUndefined();
    writeFileSync(join(home, 'config.json'), JSON.stringify({ claudePath: '/opt/claude/bin/claude' }));
    expect(loadConfig({ home }, {}).claudePath).toBe('/opt/claude/bin/claude');
    expect(loadConfig({ home }, { DRUMS_CLAUDE_PATH: '/usr/local/bin/claude' }).claudePath).toBe('/usr/local/bin/claude');
  });

  it('keeps the API key from one-off sessions unless configured, DRUMS_SESSIONS_USE_API_KEY first', () => {
    expect(loadConfig({ home }, {}).sessionsUseApiKey).toBe(false);
    writeFileSync(join(home, 'config.json'), JSON.stringify({ sessionsUseApiKey: true }));
    expect(loadConfig({ home }, {}).sessionsUseApiKey).toBe(true);
    expect(loadConfig({ home }, { DRUMS_SESSIONS_USE_API_KEY: '0' }).sessionsUseApiKey).toBe(false);
  });

  it('reads the dictation language from the file, auto by default', () => {
    writeFileSync(join(home, 'config.json'), JSON.stringify({ speech: { whisperUrl: 'http://127.0.0.1:8080', language: 'nl' } }));
    expect(loadConfig({ home }, {}).speech).toEqual({ whisperUrl: 'http://127.0.0.1:8080', language: 'nl' });
    expect(loadConfig({ home }, { DRUMS_WHISPER_URL: 'http://mac.local:9000/' }).speech?.language).toBe('nl');
  });

  it('configures a TTS server alone, with Kokoro defaults, from the file or DRUMS_TTS_URL', () => {
    writeFileSync(join(home, 'config.json'), JSON.stringify({ speech: { ttsUrl: 'http://127.0.0.1:8880' } }));
    expect(loadConfig({ home }, {}).speech).toEqual({ language: 'auto', tts: { url: 'http://127.0.0.1:8880', model: 'kokoro', voice: 'af_heart' } });
    expect(loadConfig({ home }, { DRUMS_TTS_URL: 'http://mac.local:8880/' }).speech?.tts?.url).toBe('http://mac.local:8880/');
    expect(loadConfig({ home }, { DRUMS_TTS_URL: 'nope' }).speech?.tts?.url).toBe('http://127.0.0.1:8880');
    rmSync(join(home, 'config.json'));
    expect(loadConfig({ home }, { DRUMS_TTS_URL: 'http://mac.local:8880' }).speech).toEqual({ language: 'auto', tts: { url: 'http://mac.local:8880/', model: 'kokoro', voice: 'af_heart' } });
  });

  it('reads the TTS model and voice next to the Whisper URL', () => {
    writeFileSync(join(home, 'config.json'), JSON.stringify({ speech: { whisperUrl: 'http://127.0.0.1:8080', ttsUrl: 'http://127.0.0.1:5000', ttsModel: 'piper', ttsVoice: 'nl_NL-mls-medium' } }));
    expect(loadConfig({ home }, {}).speech).toEqual({ whisperUrl: 'http://127.0.0.1:8080', language: 'auto', tts: { url: 'http://127.0.0.1:5000', model: 'piper', voice: 'nl_NL-mls-medium' } });
  });

  it('refuses a Whisper or TTS URL in the file that is not http(s)', () => {
    writeFileSync(join(home, 'config.json'), JSON.stringify({ speech: { ttsUrl: 'ftp://x' } }));
    expect(() => loadConfig({ home }, {})).toThrow(/not valid/);
    writeFileSync(join(home, 'config.json'), JSON.stringify({ speech: { whisperUrl: 'ftp://x' } }));
    expect(() => loadConfig({ home }, {})).toThrow(/not valid/);
  });

  it('reads extra allowed hosts from the environment, with none by default', () => {
    expect(loadConfig({ home }, {}).allowedHosts).toEqual([]);
    expect(loadConfig({ home }, { DRUMS_ALLOWED_HOSTS: ' Box.example , ,other.example' }).allowedHosts).toEqual(['box.example', 'other.example']);
  });

  it('lets the environment and then options win', () => {
    writeFileSync(join(home, 'config.json'), JSON.stringify({ workspacesRoot: '/file' }));
    const env = { DRUMS_HOME: home, DRUMS_WORKSPACES_ROOT: '/env', DRUMS_AGENT_MODEL: 'env-model' };
    expect(loadConfig({}, env)).toMatchObject({ workspacesRoot: '/env', models: { agent: 'env-model' } });
    expect(loadConfig({ workspacesRoot: '/opt' }, env).workspacesRoot).toBe('/opt');
  });

  it('refuses a config file with the wrong shape', () => {
    writeFileSync(join(home, 'config.json'), JSON.stringify({ workspacesRoot: 3 }));
    expect(() => loadConfig({ home }, {})).toThrow('not valid');
  });
});
