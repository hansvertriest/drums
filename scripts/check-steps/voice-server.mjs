#!/usr/bin/env node
// A throwaway drums for checking voice mode in a browser, apart from your real one:
//
//   npm run build
//   node scripts/check-steps/voice-server.mjs          # built server on :4380
//   node scripts/check-steps/voice-server.mjs --dev    # Vite on :4380, built server on :4381
//
// then, in another shell:
//
//   PLAYWRIGHT_DIR=/tmp/pw node scripts/check.mjs --steps scripts/check-steps/voice-mode.mjs '/#/w/voice-check'
//
// It starts a stub Whisper server that answers the probe and transcribes everything as
// silence (so nothing is ever sent to the agent), and a drums with a fresh home in a temp
// folder holding one workspace, `voice-check`, with one idle agent that has no session.
// No agent ever runs. Ctrl-C stops all of it.
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const dev = process.argv.includes('--dev');
const WHISPER_PORT = 4382;
const PORT = 4380;
const API_PORT = dev ? 4381 : PORT;

// Stub whisper.cpp server: `GET /` is the probe, `POST /inference` hears nothing.
const whisper = createServer((req, res) => {
  req.resume();
  res.setHeader('Content-Type', req.method === 'POST' ? 'application/json' : 'text/plain');
  res.end(req.method === 'POST' ? JSON.stringify({ text: '' }) : 'whisper stub');
});
await new Promise((ok) => whisper.listen(WHISPER_PORT, '127.0.0.1', ok));

const home = mkdtempSync(join(tmpdir(), 'drums-voice-check-'));
const workspaces = join(home, 'workspaces');
mkdirSync(join(workspaces, 'voice-check', '.drums'), { recursive: true });
writeFileSync(
  join(workspaces, 'voice-check', '.drums', 'workspace.json'),
  JSON.stringify({
    id: 'voice-check',
    goal: 'Check voice mode',
    createdAt: new Date().toISOString(),
    agents: [{ id: '00000000-0000-4000-8000-000000000001', role: 'researcher', name: 'Researcher', status: 'idle' }],
    repos: [],
    permissions: [],
    nudges: {},
  }),
);

const env = { ...process.env, DRUMS_HOME: home, DRUMS_WORKSPACES_ROOT: workspaces, DRUMS_WHISPER_URL: `http://127.0.0.1:${WHISPER_PORT}` };
delete env.DRUMS_TTS_URL;
const children = [spawn(process.execPath, ['packages/cli/dist/main.js', '--port', String(API_PORT), '--no-open'], { cwd: repo, env, stdio: 'inherit' })];
if (dev) {
  children.push(
    spawn('npx', ['vite', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'], {
      cwd: join(repo, 'packages/web'),
      env: { ...env, DRUMS_API: `http://127.0.0.1:${API_PORT}` },
      stdio: 'inherit',
    }),
  );
}
console.log(`voice check: ${dev ? 'dev' : 'built'} drums on http://127.0.0.1:${PORT}/#/w/voice-check, home ${home}`);

const stop = () => {
  for (const child of children) child.kill();
  whisper.close();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
for (const child of children) child.on('exit', stop);
