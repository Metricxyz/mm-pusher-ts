#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// ci/check-doc-addresses.mjs — refuse to ship a RETIRED deployment address in anything an operator
// copy-pastes from this repo: README.md, .env.example, skills/, src/, scripts/.
//
// Purpose: a CREATE3 address is never reclaimed, so every superseded oracle generation is still
// deployed and still accepts transactions. A stale address in .env.example does not revert — the
// pusher writes into an oracle nobody reads and every dashboard stays green. This is the same gate
// the contracts repo runs (its scripts/check-doc-addresses.mjs), applied to this repo's files.
//
// What happens: loads the retired set from the pinned contracts submodule
// (lib/smart-contracts-poc/script/config/retired-addresses.json), scans the files above for any
// 40-hex address in it, and exits non-zero on a hit. The gate is only as fresh as the submodule
// pin — bump the submodule when the contracts repo redeploys (the new canonical addresses come
// from there anyway).
//
// Opt-out for a file that must keep an old address: the literal marker `stale-addresses-ok` in it.
//
//   node ci/check-doc-addresses.mjs
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const REGISTRY = path.join(ROOT, 'lib/smart-contracts-poc/script/config/retired-addresses.json');
const ROOTS = ['skills', 'src', 'scripts'];
const FILES = ['README.md', '.env.example'];
const MARKER = 'stale-addresses-ok';

if (!fs.existsSync(REGISTRY)) {
  console.error(`missing ${path.relative(ROOT, REGISTRY)} — run git submodule update --init`);
  process.exit(1);
}
const { retired: raw, canonical } = JSON.parse(fs.readFileSync(REGISTRY, 'utf8'));
const retired = new Map(Object.entries(raw).map(([a, keys]) => [a.toLowerCase(), keys.join('/')]));

function* walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) yield* walk(full);
    else if (e.isFile()) yield full;
  }
}

const targets = [
  ...ROOTS.flatMap((d) => [...walk(path.join(ROOT, d))]),
  ...FILES.map((f) => path.join(ROOT, f)).filter((f) => fs.existsSync(f)),
];
let hits = 0;
for (const file of targets) {
  const text = fs.readFileSync(file, 'utf8');
  if (text.includes(MARKER)) continue;
  text.split('\n').forEach((line, i) => {
    for (const m of line.matchAll(/0x[0-9a-fA-F]{40}/g)) {
      const what = retired.get(m[0].toLowerCase());
      if (!what) continue;
      hits++;
      console.log(`STALE ${path.relative(ROOT, file)}:${i + 1}  ${m[0]} (retired ${what})`);
    }
  });
}

if (hits) {
  const canon = Object.entries(canonical)
    .map(([a, k]) => `  ${k.padEnd(24)} ${a}`)
    .join('\n');
  console.log(`\n${hits} retired address reference(s). Use the canonical set:\n${canon}`);
  process.exit(1);
}
console.log(`no retired addresses in ${targets.length} scanned files`);
