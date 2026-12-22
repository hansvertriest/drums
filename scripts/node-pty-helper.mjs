// node-pty's macOS prebuilds ship `spawn-helper` without its execute bit, and npm skips
// node-pty's own install scripts unless they are approved. Without the bit every spawn fails
// with "posix_spawnp failed". Runs as the root `postinstall`; harmless where there is nothing to fix.
import { chmodSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const prebuilds = join(import.meta.dirname, '..', 'node_modules', 'node-pty', 'prebuilds');
if (existsSync(prebuilds)) {
  for (const platform of readdirSync(prebuilds)) {
    const helper = join(prebuilds, platform, 'spawn-helper');
    if (existsSync(helper)) chmodSync(helper, statSync(helper).mode | 0o111);
  }
}
