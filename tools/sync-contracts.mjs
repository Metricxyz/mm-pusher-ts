#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// tools/sync-contracts.mjs — refresh this repo's vendored copies of the oracle contracts' outputs
// from a local checkout of the contracts repository. Maintainer tool: nothing in `npm test`,
// `npm run demo` or CI needs it, or needs the contracts repository at all.
//
// Purpose: the package is self-contained — it ships everything it needs from the contracts as
// committed copies, each pinned to one contracts commit (demo/artifacts/SOURCE.json). This script is
// the ONE way those copies change, so "which contracts does this repo encode for?" always has a
// single answer, and a stale copy is detectable (--check) instead of silently drifting.
//
// What it copies (contracts path -> this repo):
//   out/<File>.sol/<Name>.json  -> demo/artifacts/<Name>.json   (abi + creation bytecode the demo
//                                  deploys; run `forge build` in the checkout first)
//   contracts/oracles/compressed/codebook/spread [0 .. 10000].json -> src/compressed/codebook.json
//   script/config/retired-addresses.json -> ci/retired-addresses.json (ci/check-doc-addresses.mjs)
//   docs/{oracle-packet-structure,u64x32,codebook,slot-structure}.md -> docs/ (format specs)
// and records the checkout's commit, compiler settings and source licenses in
// demo/artifacts/SOURCE.json.
//
// Env: CONTRACTS_DIR (required) — path to the contracts checkout, built with `forge build`.
//
//   CONTRACTS_DIR=../contracts node tools/sync-contracts.mjs          # write the copies
//   CONTRACTS_DIR=../contracts node tools/sync-contracts.mjs --check  # report drift, write nothing
//
// After a sync: `npm test && npm run demo`, then commit the result in one commit.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const CHECK = process.argv.includes('--check');
const die = (m) => {
  console.error(`sync-contracts: ${m}`);
  process.exit(1);
};

if (!process.env.CONTRACTS_DIR) die('set CONTRACTS_DIR to a checkout of the oracle contracts');
const SRC = path.resolve(process.env.CONTRACTS_DIR);
if (!fs.existsSync(path.join(SRC, 'foundry.toml'))) die(`${SRC} is not a Foundry project`);

const ARTIFACTS = [
  ['CompressedOracle.sol', 'CompressedOracleV1'],
  ['PythOracle.sol', 'PythOracle'],
  ['PythLazer.sol', 'PythLazer'],
  ['TransparentUpgradeableProxy.sol', 'TransparentUpgradeableProxy'],
];
const FILES = [
  [
    'contracts/oracles/compressed/codebook/spread [0 .. 10000].json',
    'src/compressed/codebook.json',
  ],
  ['script/config/retired-addresses.json', 'ci/retired-addresses.json'],
  ...['oracle-packet-structure', 'u64x32', 'codebook', 'slot-structure'].map((d) => [
    `docs/${d}.md`,
    `docs/${d}.md`,
  ]),
];

const git = (...args) => execFileSync('git', ['-C', SRC, ...args], { encoding: 'utf8' }).trim();
const commit = git('rev-parse', 'HEAD');
if (git('status', '--porcelain', '--untracked-files=no', '--', 'contracts', 'script', 'docs')) {
  die(`${SRC} has uncommitted changes under contracts/, script/ or docs/ — pin a clean commit`);
}

const want = new Map(); // repo-relative path -> content
const source = { contractsCommit: commit, compiler: null, artifacts: {} };

for (const [file, name] of ARTIFACTS) {
  const p = path.join(SRC, 'out', file, `${name}.json`);
  if (!fs.existsSync(p)) die(`missing ${path.relative(SRC, p)} — run \`forge build\` in ${SRC}`);
  const a = JSON.parse(fs.readFileSync(p, 'utf8'));
  if (Object.keys(a.bytecode.linkReferences ?? {}).length) die(`${name} needs library linking`);
  const { compiler, settings, sources } = a.metadata;
  const sourceName = Object.keys(settings.compilationTarget)[0];
  const compilerSettings = {
    solc: compiler.version,
    evmVersion: settings.evmVersion,
    viaIR: settings.viaIR ?? false,
    optimizer: settings.optimizer,
  };
  source.compiler ??= compilerSettings;
  if (JSON.stringify(source.compiler) !== JSON.stringify(compilerSettings)) {
    die(`${name} was built with different compiler settings than the other artifacts`);
  }
  source.artifacts[name] = {
    sourceName,
    license: sources[sourceName].license,
    sourceLicenses: [...new Set(Object.values(sources).map((s) => s.license ?? 'none'))].sort(),
  };
  const out = { contractName: name, sourceName, abi: a.abi, bytecode: a.bytecode.object };
  want.set(`demo/artifacts/${name}.json`, JSON.stringify(out, null, 2) + '\n');
}
want.set('demo/artifacts/SOURCE.json', JSON.stringify(source, null, 2) + '\n');

for (const [from, to] of FILES) {
  const p = path.join(SRC, from);
  if (!fs.existsSync(p)) die(`missing ${from} in ${SRC}`);
  want.set(to, fs.readFileSync(p, 'utf8'));
}

let drift = 0;
for (const [rel, content] of want) {
  const dest = path.join(ROOT, rel);
  const have = fs.existsSync(dest) ? fs.readFileSync(dest, 'utf8') : null;
  if (have === content) continue;
  drift++;
  console.log(`  ${have === null ? 'missing' : 'differs'}: ${rel}`);
  if (!CHECK) {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, content);
  }
}

const short = commit.slice(0, 7);
if (!drift) console.log(`in sync with contracts ${short}`);
else if (CHECK) die(`${drift} file(s) differ from contracts ${short} — run without --check`);
else console.log(`wrote ${drift} file(s) from contracts ${short}`);
