// Steps for scripts/check.mjs: voice mode. Start the throwaway server first (see
// voice-server.mjs), then:
//
//   node scripts/check.mjs --steps scripts/check-steps/voice-mode.mjs '/#/w/voice-check'
//
// Chromium gets a fake microphone (a beep) and allows it without asking. The step checks
// that `/vad/` serves the voice detector's files, shoots the composer with the voice
// button, turns voice mode on, waits for the bar to say Listening and shoots it, then
// ends voice mode. Findings go to stdout as `check:` lines.

export const browserArgs = ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'];

/** What `@ricky0123/vad-web` loads at run time, with the type it must come as. */
const VAD_ASSETS = {
  'vad.worklet.bundle.min.js': /javascript/,
  'silero_vad_v5.onnx': /octet-stream/,
  'ort-wasm-simd-threaded.mjs': /javascript/,
  'ort-wasm-simd-threaded.wasm': /application\/wasm/,
};

const log = (device, what, value) => console.log(`check: [${device}] ${what}: ${JSON.stringify(value)}`);

export default async function steps(page, { device, shot }) {
  const base = new URL(page.url()).origin;
  for (const [name, type] of Object.entries(VAD_ASSETS)) {
    const response = await page.request.get(`${base}/vad/${name}`);
    const contentType = response.headers()['content-type'] ?? '';
    const size = (await response.body()).length;
    log(device, `/vad/${name}`, { status: response.status(), contentType, size });
    if (!response.ok() || !type.test(contentType) || size === 0) throw new Error(`/vad/${name} not served: ${response.status()} ${contentType}`);
  }
  const speech = await (await page.request.get(`${base}/api/speech`)).json();
  log(device, '/api/speech', speech);

  const button = page.locator('button.voice');
  await button.waitFor({ timeout: 10000 });
  log(device, 'voice button enabled', await button.isEnabled());
  await shot('composer');

  // Watch the VAD's own requests: each must come from /vad/ and succeed.
  const loaded = [];
  page.on('response', (r) => /\/vad\//.test(r.url()) && loaded.push(`${r.status()} ${new URL(r.url()).pathname}`));
  // The worklet comes through `audioWorklet.addModule`, which neither Playwright's events nor
  // resource timing report: record what it is asked to load, and whether that worked.
  await page.evaluate(() => {
    const addModule = AudioWorklet.prototype.addModule;
    window.__worklets = [];
    AudioWorklet.prototype.addModule = function (url, options) {
      const entry = { url: new URL(url, location.href).pathname, ok: null };
      window.__worklets.push(entry);
      return addModule.call(this, url, options).then(
        () => void (entry.ok = true),
        (error) => {
          entry.ok = String(error);
          throw error;
        },
      );
    };
  });
  await button.click();
  const bar = page.locator('.voice-bar');
  await bar.waitFor({ timeout: 5000 });
  await shot('starting');
  await page.locator('.voice-bar.listening, .voice-bar.hearing').waitFor({ timeout: 30000 });
  log(device, 'state', await bar.getAttribute('class'));
  log(device, 'vad requests', loaded);
  const worklets = await page.evaluate(() => window.__worklets);
  log(device, 'worklets', worklets);
  if (!worklets.some((w) => w.url === '/vad/vad.worklet.bundle.min.js' && w.ok === true)) throw new Error('the VAD worklet did not load');
  log(device, 'bar text', (await bar.textContent()).replace(/\s+/g, ' ').trim());
  await shot('listening');

  await page.locator('.voice-bar button.end').click();
  await bar.waitFor({ state: 'detached', timeout: 5000 });
  log(device, 'ended', true);
}
