#!/usr/bin/env node
// Browser check: screenshots on desktop (1440×900) and phone (390×844, touch),
// plus console errors, page errors, failed requests and HTTP errors, per route.
//
// Usage:
//   node scripts/check.mjs                       # build, start a seeded server, check the default routes
//   node scripts/check.mjs --base URL [path ...] # attach to a running drums instead
//
//   --base      attach to this URL; without it the script starts drums itself on a
//               throwaway DRUMS_HOME (a temp dir, seeded with a demo workspace and a
//               one-off session running the fake `claude` in
//               scripts/check-fake-claude.mjs) so your real ~/.drums and the API are never touched; each device
//               gets a fresh one, so one pass never sees what another changed
//   --no-build  when starting: skip `npm run build` (use the dist that is there)
//   --keep      when starting: leave the last device's server running and print its URL
//   --out       screenshot dir, default ./check-output/ (gitignored)
//   --steps     optional ES module whose default export is
//               `async (page, { path, device, shot }) => {}`; it runs after each
//               page loads, and `await shot('name')` saves an extra screenshot.
//               It may also export `browserArgs`, extra Chromium flags (e.g. a fake
//               microphone).
//   path        e.g. '/' or '/#/settings/roles' or '/#/w/<id>'. Default: every route in
//               ROUTES when started, '/' when attached.
//
// Exit code is 1 when any error was seen, 2 when it could not run.
// Playwright is a devDependency; if its browser is missing run `npx playwright install chromium`.
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DEMO_WORKSPACE = 'check-demo';
const DEMO_SESSION = 'check-session';
const DEMO_CLAUDE_SESSION = '00000000-0000-4000-8000-00000000c1a0';
/** The fake `claude` the seeded server's one-off sessions run. */
const FAKE_CLAUDE = join(dirname(fileURLToPath(import.meta.url)), 'check-fake-claude.mjs');
/** What a started server is checked on: Mission Control, a workspace, an artifact in it, Settings and a one-off session tab. */
const ROUTES = ['/#/', `/#/w/${DEMO_WORKSPACE}`, `/#/w/${DEMO_WORKSPACE}/a/a1`, '/#/settings/roles', `/#/s/${DEMO_SESSION}`];

const args = process.argv.slice(2);
const opt = { base: null, out: join(ROOT, 'check-output'), steps: null, build: true, keep: false };
const paths = [];
for (let i = 0; i < args.length; i++) {
  const flag = args[i].match(/^--(base|out|steps)$/)?.[1];
  if (flag) opt[flag] = args[++i];
  else if (args[i] === '--no-build') opt.build = false;
  else if (args[i] === '--keep') opt.keep = true;
  else paths.push(args[i]);
}

function loadPlaywright() {
  const from = process.env.PLAYWRIGHT_DIR ? join(resolve(process.env.PLAYWRIGHT_DIR), 'x.js') : import.meta.url;
  try {
    return createRequire(from)('playwright');
  } catch {
    console.error('playwright not found: run `npm install` (it is a devDependency), or set PLAYWRIGHT_DIR.');
    process.exit(2);
  }
}

// --- Starting a throwaway drums -------------------------------------------------

const json = (file, value) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
};

/** Files in the store's layout (spec §8): one finished workspace with an artifact and a thread, and one exited one-off session, whose tab starts the fake `claude`. No agent ever runs. */
function seed(home) {
  const now = Date.now();
  const at = (minutesAgo) => new Date(now - minutesAgo * 60_000).toISOString();
  const orchestrator = '00000000-0000-4000-8000-000000000001';
  const coder = '00000000-0000-4000-8000-000000000002';
  const data = join(home, 'workspaces', DEMO_WORKSPACE, '.drums');
  json(join(home, 'config.json'), {});
  json(join(data, 'workspace.json'), {
    id: DEMO_WORKSPACE,
    goal: 'Check the hub: a seeded workspace for the browser check.',
    title: 'Browser check demo',
    createdAt: at(90),
    agents: [
      { id: orchestrator, role: 'orchestrator', name: 'Orchestrator', status: 'review', promptVersion: 0 },
      { id: coder, role: 'coder', name: 'Coder', status: 'idle', closed: true, parent: orchestrator, promptVersion: 0 },
    ],
    repos: [],
    branch: `drums/${DEMO_WORKSPACE}`,
    permissions: [],
    nudges: {},
    handoversInARow: 0,
    mode: 'orchestrated',
    strategy: { id: 'lean-build', version: 0 },
  });
  json(join(data, 'artifacts', 'a1', 'meta.json'), { id: 'a1', title: 'Launch checklist', kind: 'html', createdAt: at(60) });
  json(join(data, 'artifacts', 'a1', 'v1.json'), { version: 1, by: orchestrator, note: 'v1: the checklist', at: at(60) });
  writeFileSync(
    join(data, 'artifacts', 'a1', 'v1.html'),
    '<h1>Launch checklist</h1><section><h2>Go / no-go</h2><div class="q" data-label="Ready"><p>Ready to launch?</p><select name="ready"><option></option><option>Go</option><option>No-go</option></select></div></section>\n',
  );
  const posts = [
    { kind: 'message', text: 'Check the hub.', agent: orchestrator, at: at(89) },
    { kind: 'note', title: 'Plan', message: 'A seeded note, so the thread has something in it.', agent: orchestrator, at: at(80) },
  ];
  posts.forEach((post, i) => json(join(data, 'posts', `${String(i + 1).padStart(4, '0')}.json`), { ...post, seq: i + 1 }));

  // The session runs the fake `claude` (scripts/check-fake-claude.mjs) in a folder under the temp home,
  // trusted there, and resumes a seeded transcript so the header has tokens and dollars to show.
  mkdirSync(join(home, 'project'), { recursive: true });
  const folder = realpathSync(join(home, 'project'));
  json(join(home, 'trusted-folders.json'), [folder]);
  const session = join(home, 'sessions', DEMO_SESSION);
  json(join(session, 'session.json'), {
    id: DEMO_SESSION,
    folder,
    claudeSessionId: DEMO_CLAUDE_SESSION,
    title: 'Seeded session',
    status: 'exited',
    open: true,
    cost: { costUsd: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, turns: 0 },
    createdAt: at(30),
    lastActiveAt: at(25),
  });
  const transcript = [
    { type: 'user', message: { role: 'user', content: 'What is in this folder?' }, timestamp: at(29) },
    {
      type: 'assistant',
      message: { id: 'msg_1', role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text: 'Nothing yet.' }], usage: { input_tokens: 1200, output_tokens: 340, cache_read_input_tokens: 5000, cache_creation_input_tokens: 0 } },
      timestamp: at(28),
    },
    { type: 'cost-state', totalCostUSD: 0.12 },
  ];
  const projectDir = join(home, '.claude', 'projects', folder.replace(/[^A-Za-z0-9]/g, '-'));
  mkdirSync(projectDir, { recursive: true });
  writeFileSync(join(projectDir, `${DEMO_CLAUDE_SESSION}.jsonl`), `${transcript.map((line) => JSON.stringify(line)).join('\n')}\n`);
}

const freePort = () =>
  new Promise((done, fail) => {
    const server = createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => done(port));
    });
    server.on('error', fail);
  });

async function waitFor(url, child, ms = 30_000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (child.exitCode !== null) throw new Error(`drums exited with ${child.exitCode}`);
    if (await fetch(url).then((r) => r.ok, () => false)) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`drums did not answer on ${url} within ${ms / 1000}s`);
}

async function startDrums() {
  if (opt.build) {
    console.log('building…');
    const build = spawnSync('npm', ['run', 'build'], { cwd: ROOT, stdio: ['ignore', 'ignore', 'inherit'] });
    if (build.status !== 0) {
      console.error('npm run build failed');
      process.exit(2);
    }
    opt.build = false; // once: the next device's server uses the same dist
  }
  const home = mkdtempSync(join(tmpdir(), 'drums-check-'));
  seed(home);
  const port = await freePort();
  const env = {
    ...process.env,
    DRUMS_HOME: home,
    DRUMS_WORKSPACES_ROOT: join(home, 'workspaces'),
    DRUMS_CLAUDE_PATH: FAKE_CLAUDE,
    CLAUDE_CONFIG_DIR: join(home, '.claude'),
  };
  const child = spawn(process.execPath, [join(ROOT, 'packages/cli/dist/main.js'), '--port', String(port), '--no-open'], {
    cwd: ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (d) => (output += d));
  child.stderr.on('data', (d) => (output += d));
  const base = `http://127.0.0.1:${port}`;
  try {
    await waitFor(`${base}/`, child);
  } catch (e) {
    console.error(`${e.message}\n${output}`);
    child.kill();
    process.exit(2);
  }
  console.log(`drums on ${base}, home ${home}`);
  return {
    base,
    stop() {
      child.kill();
      rmSync(home, { recursive: true, force: true });
    },
  };
}

// --- The check ------------------------------------------------------------------

const { chromium, devices } = loadPlaywright();
const stepsModule = opt.steps ? await import(pathToFileURL(resolve(opt.steps)).href) : null;
const steps = stepsModule?.default ?? null;
const DEVICES = {
  desktop: { viewport: { width: 1440, height: 900 } },
  phone: { ...devices['iPhone 13'], viewport: { width: 390, height: 844 }, defaultBrowserType: undefined },
};

if (!paths.length) paths.push(...(opt.base ? ['/'] : ROUTES));

mkdirSync(opt.out, { recursive: true });
const slug = (path) => path.replace(/^\/+/, '').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'root';
const browser = await chromium.launch({ args: stepsModule?.browserArgs ?? [] });
let problems = 0;

// Each device gets its own seeded server: what one pass does (marking a shelf entry seen,
// say) must not change what the next one finds. Attached to --base, both share it.
let server = null;
for (const [device, options] of Object.entries(DEVICES)) {
  server?.stop();
  server = opt.base ? null : await startDrums();
  const base = opt.base ?? server.base;
  for (const path of paths) {
    const context = await browser.newContext(options);
    const page = await context.newPage();
    const errors = [];
    page.on('console', (m) => m.type() === 'error' && errors.push(`console: ${m.text()}`));
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('requestfailed', (r) => {
      // The event streams are cut when the page closes; that is no failure.
      if (!/ERR_ABORTED/.test(r.failure()?.errorText ?? '')) errors.push(`requestfailed: ${r.url()} ${r.failure()?.errorText ?? ''}`);
    });
    page.on('response', (r) => r.status() >= 400 && errors.push(`http ${r.status()}: ${r.url()}`));

    const shots = [];
    const shot = async (name) => {
      const file = join(opt.out, `${slug(path)}-${device}${name ? `-${name}` : ''}.png`);
      await page.screenshot({ path: file });
      shots.push(file);
      return file;
    };
    try {
      // Event streams keep the network busy, so wait for load and then a moment for the stores to fill.
      await page.goto(new URL(path, base).href, { waitUntil: 'load' });
      await page.waitForTimeout(1500);
      const text = (await page.locator('body').innerText()).trim();
      if (!text) errors.push('blank: the page shows no text');
      await shot('');
      if (steps) await steps(page, { path, device, shot });
    } catch (e) {
      errors.push(`step: ${e.message.split('\n')[0]}`);
    }

    console.log(`\n${path} [${device}]`);
    for (const file of shots) console.log(`  shot  ${file}`);
    for (const error of errors) console.log(`  ERROR ${error}`);
    problems += errors.length;
    await context.close();
  }
}

await browser.close();
console.log(`\n${problems ? `${problems} problem(s)` : 'no console errors or failed requests'}`);
if (server && opt.keep) console.log(`server left running on ${server.base} (Ctrl-C to stop)`);
else {
  server?.stop();
  process.exit(problems ? 1 : 0);
}
