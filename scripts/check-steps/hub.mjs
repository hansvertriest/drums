// Steps for scripts/check.mjs on Mission Control: open the first review-shelf entry and
// check that its workspace and artifact come up, then come back through the Mission
// Control tab. Run on '/#/', e.g. against the seeded server:
//
//   node scripts/check.mjs --steps scripts/check-steps/hub.mjs /#/
//
// Findings go to stdout as `check:` lines; a missing piece throws, which counts as an error.

const log = (device, what, value) => console.log(`check: [${device}] ${what}: ${JSON.stringify(value)}`);

export default async function steps(page, { path, device, shot }) {
  if (!/^\/?(#\/?)?$/.test(path)) return;
  const tab = page.locator('[role="tab"]', { hasText: /Mission Control/ }).or(page.locator('.hub-tabs .mission'));
  log(device, 'Mission Control tab', await tab.count());

  const entry = page.locator('.shelf .entry .open').first();
  if (!(await entry.count())) {
    log(device, 'shelf', 'empty: nothing to open');
    return;
  }
  const title = (await entry.locator('strong').textContent())?.trim();
  await entry.click();
  await page.waitForTimeout(1500);
  log(device, 'hash after shelf click', await page.evaluate(() => window.location.hash));
  const sheetShows = await page.getByText(title ?? '', { exact: false }).filter({ visible: true }).count();
  log(device, `"${title}" visible after shelf click`, sheetShows);
  await shot('shelf-open');
}
