// The licence texts of upstream's two WebAssembly builds, the simulator's runtime and mpy-cross:
// runtime.lock.json names every text of the two release assets, by its sha256, and
// scripts/fetch-runtime.mjs stops when one is missing. Here: the lock has upstream's texts, and
// THIRD_PARTY.md and the site's own notice name each of them. That the site serves them is in
// tests/py/web.test.ts (public/) and tests/e2e/shell.spec.ts (the build).
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { thirdPartyNotices } from '../../scripts/licenses.mjs';

const ROOT = join(import.meta.dirname, '..', '..');
const UPSTREAM = join(ROOT, 'upstream/copper_and_code_studio/gen/output/licenses');
const { assets } = JSON.parse(readFileSync(join(ROOT, 'runtime.lock.json'), 'utf8')) as {
  assets: Record<'runtime' | 'mpyCross', { licenses: Record<string, string> }>;
};
const sha256 = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');

/** The first column of the table under a heading of THIRD_PARTY.md: the name of each text. */
function listed(heading: string): string[] {
  const page = readFileSync(join(ROOT, 'THIRD_PARTY.md'), 'utf8');
  const section = page.split(`\n### ${heading}\n`)[1]?.split(/\n#{2,3} /)[0] ?? '';
  return [...section.matchAll(/^\| `([^`]+\.txt)`/gm)].map((row) => String(row[1]));
}

describe('the licence texts of the WebAssembly builds', () => {
  it('are in the lock: all of upstream for the runtime, those of its parts for mpy-cross', () => {
    expect(Object.keys(assets.runtime.licenses).sort()).toEqual(readdirSync(UPSTREAM).sort());
    expect(Object.keys(assets.mpyCross.licenses).sort()).toEqual([
      'Emscripten.txt',
      'MicroPython.txt',
      'musl.txt',
    ]);
    for (const { licenses } of Object.values(assets)) {
      for (const [name, hash] of Object.entries(licenses)) {
        expect(sha256(join(UPSTREAM, name)), name).toBe(hash);
      }
    }
  });

  it('are listed in THIRD_PARTY.md, each build with its own', () => {
    expect(listed('The WebAssembly runtime of the simulator').sort()).toEqual(
      Object.keys(assets.runtime.licenses).sort(),
    );
    expect(listed('mpy-cross in WebAssembly').sort()).toEqual(
      Object.keys(assets.mpyCross.licenses).sort(),
    );
  });

  it('are named in the notice the About box links', () => {
    const notices = thirdPartyNotices();
    for (const name of Object.keys(assets.runtime.licenses)) {
      expect(notices).toContain(`../runtime/licenses/${name}`);
    }
    for (const name of Object.keys(assets.mpyCross.licenses)) {
      expect(notices).toContain(`../mpy-cross/licenses/${name}`);
    }
  });
});
