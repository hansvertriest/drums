// Steps for scripts/check.mjs: the New workspace dialog, a role's prompt anatomy in
// Settings and the "What it was told" sheet. Run against '/':
//
//   node scripts/check.mjs --steps scripts/check-steps/new-workspace.mjs /
//
// It creates an orchestrated workspace with no repos (nothing is cloned), never sends
// a first message (that would start a real orchestrator), and archives it at the end.
// Set TOLD_WS to a workspace whose orchestrator has recorded turns; default is the
// first active workspace. Findings go to stdout as `check:` lines.

const log = (device, what, value) => console.log(`check: [${device}] ${what}: ${JSON.stringify(value)}`);
const visible = async (locator) => (await locator.count()) > 0 && locator.first().isVisible();

async function openNewWorkspace(page) {
  const main = page.locator('.action-button.primary:visible', { hasText: 'New workspace' });
  if (await main.count()) return main.first().click();
  // Phone: the strip lives in a drawer behind the Workspaces button.
  // The closed drawer is translated off-screen, which Playwright still counts as visible,
  // so open it by its toggle's state rather than by the button's visibility.
  const menu = page.locator('button.menu[aria-label="Workspaces"]:visible');
  if ((await menu.count()) && (await menu.getAttribute('aria-expanded')) !== 'true') {
    await menu.click();
    await page.waitForTimeout(400); // let the drawer slide in
  }
  // The desktop rail is 56px wide and the label overflows it: click the + icon, as a person would.
  const plus = page.locator('button.new:visible').first();
  const touch = await page.evaluate(() => matchMedia('(pointer: coarse)').matches);
  await (touch ? plus.tap({ position: { x: 20, y: 24 } }) : plus.click({ position: { x: 20, y: 24 } }));
}

export default async function steps(page, { device, shot }) {
  const base = new URL(page.url()).origin;
  // New workspace dialog.
  await openNewWorkspace(page);
  const dialog = page.locator('form.modal[aria-label="New workspace"]');
  await dialog.waitFor();
  log(device, 'name focused', await page.evaluate(() => document.activeElement?.id === 'name'));
  log(device, 'orchestrate on', await dialog.locator('.orchestrate input').isChecked());
  log(device, 'strategy', await dialog.locator('#strategy option:checked').textContent());
  const name = `Check ${device} ${Date.now().toString(36)}`;
  await page.fill('#name', name);
  // The project list loads after the dialog opens.
  await dialog.locator('.repo').first().waitFor({ timeout: 5000 }).catch(() => {});
  const repo = dialog.locator('.repo .pick input').first();
  if (await repo.count()) {
    await repo.check();
    log(device, 'branch shown', await dialog.locator('#branch').isVisible());
    log(device, 'branch value', await dialog.locator('#branch').inputValue());
    await shot('dialog-repo');
    await repo.uncheck();
  } else log(device, 'branch', 'no projects to pick');
  log(device, 'branch hidden without repos', !(await visible(dialog.locator('#branch'))));
  await shot('dialog');

  // Create it with just the name.
  const before = await page.evaluate(() => location.hash);
  await dialog.locator('button[type="submit"]').click();
  await page.waitForFunction((old) => /^#\/w\//.test(location.hash) && location.hash !== old, before, { timeout: 15000 });
  const ws = decodeURIComponent(await page.evaluate(() => location.hash.slice(4)));
  log(device, 'workspace', ws);
  const empty = page.locator('.empty', { hasText: 'Your first message becomes its goal' });
  await empty.first().waitFor({ timeout: 10000 }).catch(() => {});
  log(device, 'goal hint', await visible(empty));
  const composer = page.locator('textarea').last();
  log(device, 'composer enabled', (await composer.count()) > 0 && (await composer.isEnabled()));
  await shot('created');
  const archived = await page.request.post(`${base}/api/workspaces/${encodeURIComponent(ws)}/archive`);
  log(device, 'archived', archived.status());

  // Settings → Coder: the prompt anatomy.
  await page.goto(`${base}/#/settings/roles`);
  await page.locator('nav.roles button.role:visible', { hasText: 'Coder' }).first().click();
  const anatomy = page.locator('section.anatomy');
  await anatomy.waitFor({ timeout: 10000 });
  await anatomy.locator('article.block').first().waitFor({ timeout: 10000 });
  log(device, 'anatomy parts', await anatomy.locator('article.block .head b').allTextContents().then((t) => t.map((s) => s.replace(/\s+/g, ' ').trim())));
  await shot('anatomy');
  await anatomy.scrollIntoViewIfNeeded();
  await page.mouse.wheel(0, 800);
  await shot('anatomy-scrolled');

  // "What it was told".
  const list = await (await page.request.get(`${base}/api/workspaces`)).json();
  const toldWs = process.env.TOLD_WS ?? list.find((w) => !w.archived)?.id;
  await page.goto(`${base}/#/w/${encodeURIComponent(toldWs)}`);
  const pin = page.locator('[data-node="orchestrator"]');
  await pin.waitFor({ timeout: 10000 });
  if ((await pin.locator('.toggle').getAttribute('aria-expanded')) !== 'true') await pin.locator('.toggle').click();
  await pin.locator('button.told').click();
  const sheet = page.locator('section.told[aria-label="What it was told"]');
  await sheet.waitFor({ timeout: 10000 });
  await page.waitForTimeout(500);
  log(device, 'told workspace', toldWs);
  log(device, 'told empty', await visible(sheet.locator('.empty')) && (await sheet.locator('.empty').first().textContent()).trim());
  const switches = sheet.locator('input[role="switch"]:not([disabled])');
  log(device, 'told switches', await switches.count());
  await shot('told');
  if (await switches.count()) {
    const first = switches.first();
    const before = await first.isChecked();
    await first.click();
    await page.waitForTimeout(300);
    log(device, 'switch toggled', (await first.isChecked()) !== before);
    await first.click();
    await page.waitForTimeout(300);
    log(device, 'switch restored', (await first.isChecked()) === before);
  }
}
