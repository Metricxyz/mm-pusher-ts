// SPDX-License-Identifier: MIT
/**
 * Guards the links from code, scripts, skills and README into the format pages: every
 * reference of the form `docs/<page>.md "<Heading>"` (optionally `docs/<page>.md ("<Heading>")`
 * or with a comma) must name a heading that exists in that page. The pages are synced byte for
 * byte from oracle-contracts, so a renamed heading upstream shows up here after a sync.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
// The heading may follow on the next comment line (` * ` or `// ` continuation).
const REF_RE = /docs\/([\w-]+\.md),?\s*(?:(?:\*|\/\/)\s*)?\(?\s*"([^"]+)"/g;
const SCAN = ['src', 'scripts', 'demo', 'skills', 'test', 'README.md', 'AGENTS.md'];

function* files(p: string): Generator<string> {
  if (statSync(p).isDirectory()) {
    for (const e of readdirSync(p)) yield* files(join(p, e));
  } else if (/\.(ts|md|sh|mjs)$/.test(p)) yield p;
}

const refs = SCAN.flatMap((p) => [...files(join(ROOT, p))]).flatMap((file) =>
  [...readFileSync(file, 'utf8').matchAll(REF_RE)].map((m) => ({
    file: relative(ROOT, file),
    page: m[1],
    heading: m[2],
  })),
);

describe('references into docs/', () => {
  it('finds references to check', () => {
    expect(refs.length).toBeGreaterThan(0);
  });
  for (const { file, page, heading } of refs) {
    it(`${file} → docs/${page} "${heading}"`, () => {
      const headings = readFileSync(join(ROOT, 'docs', page), 'utf8')
        .split('\n')
        .filter((l) => l.startsWith('#'))
        .map((l) => l.replace(/^#+\s*/, '').trim());
      expect(headings.some((h) => h === heading || h.startsWith(`${heading} (`))).toBe(true);
    });
  }
});
