#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// tools/sync-contracts.mjs — refresh this repo's vendored copies of the oracle contracts' outputs
// from a local, built checkout of Metricxyz/oracle-contracts. Maintainer tool: nothing in
// `npm test`, `npm run demo` or CI needs it, or needs another repository at all.
//
// Purpose: the package is self-contained — it ships everything it needs from the contracts as
// committed copies, pinned to the oracle-contracts commit recorded in demo/artifacts/SOURCE.json.
// This script is the ONE way those copies change, so "which contracts does this repo encode
// for?" always has a single answer, and --check detects a stale copy.
//
// What it copies (oracle-contracts path -> this repo):
//   out/<File>.sol/<Name>.json -> demo/artifacts/<Name>.json   (abi + creation bytecode the demo
//                                 deploys; run `forge build` in the checkout first)
//   contracts/oracles/compressed/codebook/spread [0 .. 10000].json -> src/compressed/codebook.json
//   docs/{oracle-packet-structure,u64x32,codebook,slot-structure,relay-payload-format}.md -> docs/
//     (the five format pages, byte for byte)
// and writes demo/artifacts/SOURCE.json: the pinned commit, the compiler settings, each
// artifact's licenses, and the CompressedOracleV1 / PythOracle / ChainlinkOracle addresses read
// from docs/DEPLOYMENTS.md. The same three addresses are the defaults of
// COMPRESSED_ORACLE_ADDRESS / PYTH_ORACLE_ADDRESS / CHAINLINK_ORACLE_ADDRESS in .env.example:
// the sync writes those three lines and --check reports them when they differ (the rest of
// .env.example is left as it is; ci/check-doc-addresses.mjs checks the same lines in CI).
//
// The pinned commit is the last one that changed an input (contracts/, lib/, foundry.toml,
// remappings.txt, the five pages, docs/DEPLOYMENTS.md), so later commits that touch none of them
// are not drift. The checkout must have no uncommitted or untracked change to an input, every
// source file recorded in an artifact's metadata must hash to the file on disk, and the
// artifact's compiler settings must equal foundry.toml's [profile.default] (a stale `out/`
// fails either check).
// License texts: every artifact ships the license texts of all its sources, copied to
// demo/artifacts/licenses/ and listed per artifact in SOURCE.json — lib/<repo>/LICENSE for a
// source under lib/<repo>/, and licenses/{MIT,BUSL}_LICENSE for a source under contracts/. An
// artifact whose own source file carries SPDX "UNLICENSED" needs an entry in REPO_LICENSES
// below; SOURCE.json then records that repository's license.
//
// Env: CONTRACTS_DIR (required) — path to the oracle-contracts checkout, built with `forge build`.
//
//   CONTRACTS_DIR=../oracle-contracts node tools/sync-contracts.mjs          # write the copies
//   CONTRACTS_DIR=../oracle-contracts node tools/sync-contracts.mjs --check  # report drift only
//
// After a sync: `npm test && npm run demo`, then commit the result in one commit.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { keccak256 } from 'ethers';

const ROOT = path.resolve(import.meta.dirname, '..');
const CHECK = process.argv.includes('--check');
const die = (m) => {
  console.error(`sync-contracts: ${m}`);
  process.exit(1);
};

if (!process.env.CONTRACTS_DIR) die('set CONTRACTS_DIR to a built checkout of oracle-contracts');
const SRC = path.resolve(process.env.CONTRACTS_DIR);
if (!fs.existsSync(path.join(SRC, 'foundry.toml'))) die(`${SRC} is not a Foundry project`);

const ARTIFACTS = [
  ['CompressedOracle.sol', 'CompressedOracleV1'],
  ['PythOracle.sol', 'PythOracle'],
  ['PythLazer.sol', 'PythLazer'],
  ['TransparentUpgradeableProxy.sol', 'TransparentUpgradeableProxy'],
];
// The license of the repository an artifact comes from, for an artifact whose own source file's
// SPDX header reads "UNLICENSED" (its lib/<repo>/LICENSE is among the copied texts).
const REPO_LICENSES = { PythLazer: 'Apache-2.0' };
// License text of oracle-contracts' own sources (contracts/), by SPDX id.
const OWN_LICENSE_TEXTS = { MIT: 'licenses/MIT_LICENSE', 'BUSL-1.1': 'licenses/BUSL_LICENSE' };
const LICENSES_DIR = 'demo/artifacts/licenses';
const CODEBOOK = 'contracts/oracles/compressed/codebook/spread [0 .. 10000].json';
const DOCS = [
  'oracle-packet-structure',
  'u64x32',
  'codebook',
  'slot-structure',
  'relay-payload-format',
].map((d) => `docs/${d}.md`);
const DEPLOYMENTS = 'docs/DEPLOYMENTS.md';
const DEPLOYED = ['CompressedOracleV1', 'PythOracle', 'ChainlinkOracle'];
const ENV_EXAMPLE = '.env.example';
const ENV_VARS = {
  CompressedOracleV1: 'COMPRESSED_ORACLE_ADDRESS',
  PythOracle: 'PYTH_ORACLE_ADDRESS',
  ChainlinkOracle: 'CHAINLINK_ORACLE_ADDRESS',
};
const INPUTS = [
  'contracts',
  'lib',
  'licenses',
  'foundry.toml',
  'remappings.txt',
  ...DOCS,
  DEPLOYMENTS,
];

const git = (...args) => execFileSync('git', ['-C', SRC, ...args], { encoding: 'utf8' }).trim();
if (git('status', '--porcelain', '--', ...INPUTS)) {
  die(`${SRC} has uncommitted or untracked changes in the inputs — pin a clean commit`);
}
const commit = git('log', '-1', '--format=%H', 'HEAD', '--', ...INPUTS);
if (!commit) die(`${SRC} has no commit with the copied inputs`);

// [profile.default] compiler keys of foundry.toml, compared with every artifact's metadata.
const profile = {};
let inDefault = false;
for (const line of fs.readFileSync(path.join(SRC, 'foundry.toml'), 'utf8').split('\n')) {
  const section = line.match(/^\s*\[([^\]]+)\]/);
  if (section) inDefault = section[1] === 'profile.default';
  const kv =
    inDefault &&
    line.match(/^\s*(solc|optimizer|optimizer_runs|via_ir|evm_version)\s*=\s*(.+?)\s*$/);
  if (kv) profile[kv[1]] = kv[2].replace(/^['"]|['"]$/g, '');
}
const expected = {
  solc: (s) => s.solc.startsWith(`${profile.solc}+`),
  optimizer: (s) => String(s.optimizer.enabled) === profile.optimizer,
  optimizer_runs: (s) => String(s.optimizer.runs) === profile.optimizer_runs,
  via_ir: (s) => String(s.viaIR) === profile.via_ir,
  evm_version: (s) => s.evmVersion === profile.evm_version,
};

const read = (rel) => {
  const p = path.join(SRC, rel);
  if (!fs.existsSync(p)) die(`missing ${rel} in ${SRC}`);
  return fs.readFileSync(p);
};
const want = new Map(); // repo-relative path -> content (string or Buffer)
const source = {
  repository: 'Metricxyz/oracle-contracts',
  commit,
  compiler: null,
  artifacts: {},
  deployments: {},
};

for (const [file, name] of ARTIFACTS) {
  const p = path.join(SRC, 'out', file, `${name}.json`);
  if (!fs.existsSync(p)) die(`missing ${path.relative(SRC, p)} — run \`forge build\` in ${SRC}`);
  const a = JSON.parse(fs.readFileSync(p, 'utf8'));
  if (Object.keys(a.bytecode.linkReferences ?? {}).length) die(`${name} needs library linking`);
  const { compiler, settings, sources } = a.metadata;
  for (const [src, { keccak256: hash }] of Object.entries(sources)) {
    const onDisk = path.join(SRC, src);
    if (!fs.existsSync(onDisk) || keccak256(fs.readFileSync(onDisk)) !== hash) {
      die(`${name} was built from a different ${src} — run \`forge build\` in ${SRC}`);
    }
  }
  const sourceName = Object.keys(settings.compilationTarget)[0];
  const compilerSettings = {
    solc: compiler.version,
    evmVersion: settings.evmVersion,
    viaIR: settings.viaIR ?? false,
    optimizer: settings.optimizer,
  };
  for (const [key, matches] of Object.entries(expected)) {
    if (key in profile && !matches(compilerSettings)) {
      die(`${name} was not built with foundry.toml's ${key} — run \`forge build\` in ${SRC}`);
    }
  }
  source.compiler ??= compilerSettings;
  if (JSON.stringify(source.compiler) !== JSON.stringify(compilerSettings)) {
    die(`${name} was built with different compiler settings than the other artifacts`);
  }
  const spdx = sources[sourceName].license;
  if (spdx === 'UNLICENSED' && !REPO_LICENSES[name]) {
    die(`${name}'s source is SPDX UNLICENSED and has no entry in REPO_LICENSES`);
  }
  const licenseFiles = new Set();
  for (const [src, { license }] of Object.entries(sources)) {
    const lib = src.startsWith('lib/') && src.split('/')[1];
    const from = lib ? `lib/${lib}/LICENSE` : OWN_LICENSE_TEXTS[license];
    if (!from) die(`${src} (${name}) has SPDX ${license ?? 'none'} and no license text to copy`);
    const copy = `${LICENSES_DIR}/${lib ? `${lib}-LICENSE` : `oracle-contracts-${path.basename(from)}`}`;
    want.set(copy, read(from));
    licenseFiles.add(copy);
  }
  source.artifacts[name] = {
    sourceName,
    license: REPO_LICENSES[name] ?? spdx,
    ...(REPO_LICENSES[name] && { sourceSpdx: spdx }),
    sourceLicenses: [...new Set(Object.values(sources).map((s) => s.license ?? 'none'))].sort(),
    licenseFiles: [...licenseFiles].sort(),
  };
  const out = { contractName: name, sourceName, abi: a.abi, bytecode: a.bytecode.object };
  want.set(`demo/artifacts/${name}.json`, JSON.stringify(out, null, 2) + '\n');
}

want.set('src/compressed/codebook.json', read(CODEBOOK));
for (const doc of DOCS) want.set(doc, read(doc));

// The address of each deployed oracle: the first address in its DEPLOYMENTS.md table row.
for (const line of read(DEPLOYMENTS).toString('utf8').split('\n')) {
  const name = DEPLOYED.find((n) => line.startsWith(`| \`${n}\``));
  const address = line.match(/0x[0-9a-fA-F]{40}/)?.[0];
  if (!name || !address) continue;
  if (source.deployments[name]) die(`${DEPLOYMENTS} lists ${name} twice`);
  source.deployments[name] = address;
}
for (const n of DEPLOYED) if (!source.deployments[n]) die(`${DEPLOYMENTS} has no row for ${n}`);
want.set('demo/artifacts/SOURCE.json', JSON.stringify(source, null, 2) + '\n');

// .env.example's address defaults are the DEPLOYMENTS.md addresses; the rest of the file is kept.
let envExample = fs.readFileSync(path.join(ROOT, ENV_EXAMPLE), 'utf8');
for (const [name, variable] of Object.entries(ENV_VARS)) {
  const line = new RegExp(`^${variable}=.*$`, 'm');
  if (!line.test(envExample)) die(`${ENV_EXAMPLE} has no ${variable} line`);
  envExample = envExample.replace(line, `${variable}=${source.deployments[name]}`);
}
want.set(ENV_EXAMPLE, envExample);

let drift = 0;
for (const [rel, content] of want) {
  const dest = path.join(ROOT, rel);
  const have = fs.existsSync(dest) ? fs.readFileSync(dest) : null;
  if (have?.equals(Buffer.from(content))) continue;
  drift++;
  console.log(`  ${have === null ? 'missing' : 'differs'}: ${rel}`);
  if (!CHECK) {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, content);
  }
}

const short = commit.slice(0, 7);
if (!drift) console.log(`in sync with oracle-contracts ${short}`);
else if (CHECK) die(`${drift} file(s) differ from oracle-contracts ${short} — run without --check`);
else console.log(`wrote ${drift} file(s) from oracle-contracts ${short}`);
