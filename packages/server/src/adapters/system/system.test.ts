import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createSystemClock } from './clock.js';
import { createFsDesignFiles } from './design-files.js';
import { createUuidIds } from './ids.js';

describe('system adapters', () => {
  it('tells the time', () => {
    expect(createSystemClock().now()).toBeInstanceOf(Date);
  });

  it('never repeats an id', () => {
    const ids = createUuidIds();
    expect(ids.next()).not.toBe(ids.next());
  });

  it('reads when a design file was written, and removes it, quiet about one that is not there', async () => {
    const files = createFsDesignFiles();
    const path = join(await mkdtemp(join(tmpdir(), 'drums-design-')), 'api.dyffle.design.json');
    expect(await files.writtenAt(path)).toBeUndefined();
    await writeFile(path, '{}');
    expect(await files.writtenAt(path)).toBeInstanceOf(Date);
    await files.remove(path);
    expect(await files.writtenAt(path)).toBeUndefined();
    await expect(files.remove(path)).resolves.toBeUndefined();
  });
});
