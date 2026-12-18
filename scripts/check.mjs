#!/usr/bin/env node
// Browser check: screenshots on desktop (1440×900) and phone (390×844, touch),
// plus console errors and failed requests, for each path.
//
// Usage:
//   node scripts/check.mjs [--base URL] [--out DIR] [--steps FILE] [path ...]
//
//   --base   base URL, default http://127.0.0.1:4380
//   --out    screenshot dir, default /tmp/drums-check/
//   --steps  optional ES module whose default export is
//            `async (page, { path, device, shot }) => {}`; it runs after each
//            page loads, and `await shot('name')` saves an extra screenshot.
//            It may also export `browserArgs`, extra Chromium flags (e.g. a fake
//            microphone).
//   path     e.g. '/' or '/#/settings' or '/#/w/<id>'; default '/'
//
// Playwright isn't a dependency of this repo. Point PLAYWRIGHT_DIR at a folder
// with playwright installed (e.g. `npm i playwright` in /tmp/pw) or run with
// it resolvable from here. Exit code is 1 when any console error or failed
// request was seen.
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
const opt = { base: 'http://127.0.0.1:4380', out: '/tmp/drums-check/', steps: null };
const paths = [];
for (let i = 0; i < args.length; i++) {
  const flag = args[i].match(/^--(base|out|steps)$/)?.[1];
  if (flag) opt[flag] = args[++i];
  else paths.push(args[i]);
}
if (!paths.length) paths.push('/');

function loadPlaywright() {
  const from = process.env.PLAYWRIGHT_DIR ? join(resolve(process.env.PLAYWRIGHT_DIR), 'x.js') : import.meta.url;
  try {
    return createRequire(from)('playwright');
  } catch {
    console.error('playwright not found: set PLAYWRIGHT_DIR to a folder where `npm i playwright` ran.');
    process.exit(2);
  }
}

const { chromium, devices } = loadPlaywright();
const stepsModule = opt.steps ? await import(pathToFileURL(resolve(opt.steps)).href) : null;
const steps = stepsModule?.default ?? null;
const DEVICES = {
  desktop: { viewport: { width: 1440, height: 900 } },
  phone: { ...devices['iPhone 13'], viewport: { width: 390, height: 844 }, defaultBrowserType: undefined },
};

mkdirSync(opt.out, { recursive: true });
const slug = (path) => path.replace(/^\/+/, '').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'root';
const browser = await chromium.launch({ args: stepsModule?.browserArgs ?? [] });
let problems = 0;

for (const path of paths) {
  for (const [device, options] of Object.entries(DEVICES)) {
    const context = await browser.newContext(options);
    const page = await context.newPage();
    const errors = [];
    page.on('console', (m) => m.type() === 'error' && errors.push(`console: ${m.text()}`));
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('requestfailed', (r) => errors.push(`requestfailed: ${r.url()} ${r.failure()?.errorText ?? ''}`));
    page.on('response', (r) => r.status() >= 400 && errors.push(`http ${r.status()}: ${r.url()}`));

    const shots = [];
    const shot = async (name) => {
      const file = join(opt.out, `${slug(path)}-${device}${name ? `-${name}` : ''}.png`);
      await page.screenshot({ path: file });
      shots.push(file);
      return file;
    };
    await page.goto(new URL(path, opt.base).href, { waitUntil: 'networkidle' });
    await shot('');
    if (steps) {
      try {
        await steps(page, { path, device, shot });
      } catch (e) {
        errors.push(`step: ${e.message.split('\n')[0]}`);
      }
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
process.exit(problems ? 1 : 0);
