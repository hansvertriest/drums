// Steps for scripts/check.mjs on a one-off session tab: the terminal renders the fake
// `claude` (scripts/check-fake-claude.mjs), echoes what is typed, sends Esc from the key
// bar on a phone, redraws the screen after a trip to Mission Control (the replay), and
// shows the Restart bar once the process exits. Run on the seeded session:
//
//   node scripts/check.mjs --steps scripts/check-steps/terminal.mjs /#/s/check-session
//
// Findings go to stdout as `check:` lines; a missing piece throws, which counts as an error.

const log = (device, what, value) => console.log(`check: [${device}] ${what}: ${JSON.stringify(value)}`);

/** The terminal's text, row by row, from its buffer: the WebGL renderer leaves none in the DOM. */
const screen = (page) =>
  page
    .locator('.terminal-view [data-terminal]')
    .evaluate((el) => el.terminalText?.() ?? el.querySelector('.xterm-rows')?.innerText ?? '')
    .catch(() => '');

/**
 * The share of the terminal's drawn pixels that differ from its background (its top-left pixel), from a screenshot: the
 * buffer can hold text while the renderer draws nothing (a WebGL canvas with too small a backing store), so the text
 * alone does not show the screen is readable. The PNG is decoded in the page, which needs no image library here.
 */
async function inked(page) {
  const png = await page.locator('.terminal-view .xterm-screen').screenshot();
  return page.evaluate(async (src) => {
    const img = new Image();
    img.src = src;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width;
    c.height = img.height;
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0);
    const { data } = g.getImageData(0, 0, c.width, c.height);
    const [r, gr, b] = data;
    let ink = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (Math.abs(data[i] - r) + Math.abs(data[i + 1] - gr) + Math.abs(data[i + 2] - b) > 48) ink++;
    }
    return ink / (data.length / 4);
  }, `data:image/png;base64,${png.toString('base64')}`);
}

/** Throws when the terminal shows nothing but its background. */
async function expectDrawn(page, device, when) {
  const share = await inked(page);
  log(device, `drawn pixels ${when} (share)`, Number(share.toFixed(4)));
  if (share < 0.001) throw new Error(`the terminal is blank ${when}: its buffer has text but nothing is drawn`);
}

async function waitForText(page, text, what, ms = 8000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if ((await screen(page)).includes(text)) return;
    await page.waitForTimeout(150);
  }
  throw new Error(`${what}: "${text}" never showed; the screen holds ${JSON.stringify((await screen(page)).slice(-300))}`);
}

export default async function steps(page, { path, device, shot }) {
  if (!/^\/?#\/s\//.test(path)) return;
  const sessionHash = new URL(path, 'http://x').hash;

  await waitForText(page, 'FAKE CLAUDE', 'first render');
  // The WebGL renderer draws into a canvas; the DOM renderer keeps its rows in `.xterm-rows`.
  // Give the WebGL guard a render to fall back to the DOM renderer where the canvas cannot draw.
  await page.waitForTimeout(300);
  const renderer = await page.evaluate(() => (document.querySelector('.terminal-view .xterm-screen canvas') ? 'webgl' : 'dom'));
  log(device, 'renderer', renderer);
  log(device, 'pixel ratio', await page.evaluate(() => devicePixelRatio));
  await expectDrawn(page, device, 'on first render');
  const fit = await page.evaluate(() => {
    const box = (sel) => document.querySelector(`.terminal-view ${sel}`)?.getBoundingClientRect();
    const host = box('[data-terminal]');
    return { host: [host?.width, host?.height], rows: [box('.xterm-screen')?.width, box('.xterm-screen')?.height] };
  });
  log(device, 'fit (terminal box, drawn rows)', fit);
  if (fit.rows[0] > fit.host[0] || fit.rows[1] > fit.host[1]) throw new Error(`the rows (${fit.rows}) overflow the terminal box (${fit.host})`);
  log(device, 'resumed the seeded conversation', (await screen(page)).includes('resumed conversation'));

  const box = await page.locator('.terminal-view').boundingBox();
  const tab = await page.locator('.session-view').boundingBox();
  log(device, 'terminal box', box && { width: Math.round(box.width), height: Math.round(box.height) });
  log(device, 'session view box', tab && { width: Math.round(tab.width), height: Math.round(tab.height) });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  log(device, 'horizontal overflow (px)', overflow);
  if (overflow > 0) throw new Error(`the page scrolls sideways by ${overflow}px`);
  log(device, 'header', (await page.locator('.session-view .head').innerText()).replace(/\s+/g, ' '));

  // Typing: xterm's hidden textarea has the focus once the terminal is clicked.
  await page.locator('.terminal-view .screen').click();
  await page.keyboard.type('hello drums');
  await page.keyboard.press('Enter');
  await waitForText(page, 'you said: hello drums', 'echo');
  await shot('typed');

  const keys = page.locator('.terminal-view .keys');
  const keysShown = await keys.isVisible();
  log(device, 'key bar visible', keysShown);
  if (device === 'phone') {
    if (!keysShown) throw new Error('the key bar is hidden on a phone');
    const fits = await keys.evaluate((bar) => bar.scrollWidth <= bar.clientWidth);
    log(device, 'every key fits the bar', fits);
    if (!fits) throw new Error('the key bar scrolls: not every key fits a 390px phone');
    await keys.locator('[data-key="Esc"]').click();
    await waitForText(page, '⎋', 'Esc from the key bar');
    await shot('keys');
  } else if (keysShown) throw new Error('the key bar shows on a desktop');

  // Away and back: the hidden tab's socket closes; coming back replays the screen.
  const mission = page.locator('.tab-bar .tab.mission');
  if (await mission.isVisible()) await mission.click();
  else await page.evaluate(() => (window.location.hash = '#/'));
  await page.waitForTimeout(800);
  log(device, 'terminal gone on Mission Control', (await page.locator('.terminal-view').count()) === 0);
  const back = page.locator('.tab-bar .tab.session .pick').first();
  log(device, 'back through', (await back.isVisible()) ? 'the session tab' : 'the hash');
  if (await back.isVisible()) await back.click();
  else await page.evaluate((hash) => (window.location.hash = hash), sessionHash);
  await waitForText(page, 'you said: hello drums', 'replay after coming back');
  log(device, 'replay redrew the screen', true);
  await expectDrawn(page, device, 'after the replay');
  await shot('replayed');

  // Exit: the fake quits on /exit, and the Restart bar appears.
  await page.locator('.terminal-view .screen').click();
  await page.keyboard.type('/exit');
  await page.keyboard.press('Enter');
  const bar = page.locator('.terminal-view .exit');
  await bar.waitFor({ state: 'visible', timeout: 8000 });
  log(device, 'exit bar', (await bar.innerText()).replace(/\s+/g, ' '));
  await shot('exited');

  await bar.locator('.restart').click();
  await waitForText(page, 'resumed conversation', 'restart', 8000);
  await page.waitForFunction(() => !document.querySelector('.terminal-view .exit'), null, { timeout: 5000 });
  log(device, 'restart brought it back', true);

  // Dark mode: the terminal follows the page's tokens when the system setting changes.
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForTimeout(300);
  const colours = await page.evaluate(() => ({
    surface: getComputedStyle(document.documentElement).getPropertyValue('--surface').trim(),
    terminal: getComputedStyle(document.querySelector('.terminal-view .xterm-scrollable-element') ?? document.body).backgroundColor,
    viewport: getComputedStyle(document.querySelector('.terminal-view .xterm-viewport') ?? document.body).backgroundColor,
  }));
  log(device, 'dark colours', colours);
  if (colours.viewport !== colours.terminal) throw new Error(`the viewport (${colours.viewport}) shows around the terminal (${colours.terminal})`);
  await expectDrawn(page, device, 'in dark mode');
  await shot('dark');
}
