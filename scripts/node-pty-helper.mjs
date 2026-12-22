// node-pty's macOS prebuilds ship `spawn-helper` without its execute bit, and npm skips
// node-pty's own install scripts unless they are approved. Without the bit every spawn fails
// with "posix_spawnp failed". Runs as the root `postinstall`. On Linux node-pty builds from source and has no
// prebuilds to fix, so this does nothing; it never fails an install.
import { chmodSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const prebuilds = join(import.meta.dirname, '..', 'node_modules', 'node-pty', 'prebuilds');
try {
  if (existsSync(prebuilds)) {
    for (const platform of readdirSync(prebuilds)) {
      const helper = join(prebuilds, platform, 'spawn-helper');
      if (existsSync(helper)) chmodSync(helper, statSync(helper).mode | 0o111);
    }
  }
} catch (error) {
  console.warn(`node-pty-helper: could not make spawn-helper executable (${error.message}); terminal sessions may fail to start.`);
}
