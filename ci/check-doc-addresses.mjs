#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// ci/check-doc-addresses.mjs — outside demo/artifacts/SOURCE.json, the deployed-contract addresses
// live in .env.example only, and they are the addresses oracle-contracts' docs/DEPLOYMENTS.md lists.
//
// Purpose: a wrong oracle address does not revert — the pusher writes into a contract no provider
// reads. This gate keeps the one place that holds the addresses equal to the deployment record.
//
// What happens: reads the CompressedOracleV1 / PythOracle / ChainlinkOracle addresses that
// tools/sync-contracts.mjs recorded from DEPLOYMENTS.md in demo/artifacts/SOURCE.json, and fails
// when
//   - COMPRESSED_ORACLE_ADDRESS, PYTH_ORACLE_ADDRESS or CHAINLINK_ORACLE_ADDRESS in .env.example
//     differs from the recorded address;
//   - .env.example, README.md, AGENTS.md, docs/, skills/, src/ or scripts/ contain any other
//     40-hex address;
//   - a recorded address appears in any repository file (tracked or not ignored) other than
//     .env.example and SOURCE.json.
//
//   node ci/check-doc-addresses.mjs
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const SOURCE = 'demo/artifacts/SOURCE.json';
const ENV_FILE = '.env.example';
const ENV_VARS = {
  CompressedOracleV1: 'COMPRESSED_ORACLE_ADDRESS',
  PythOracle: 'PYTH_ORACLE_ADDRESS',
  ChainlinkOracle: 'CHAINLINK_ORACLE_ADDRESS',
};
// Files that may name no address other than the deployments (and only .env.example those).
const DOC_PATHS = [ENV_FILE, 'README.md', 'AGENTS.md', 'docs/', 'skills/', 'src/', 'scripts/'];
const ADDRESS = /0x[0-9a-fA-F]{40}(?![0-9a-fA-F])/g;

const { deployments } = JSON.parse(fs.readFileSync(path.join(ROOT, SOURCE), 'utf8'));
const deployed = new Map(Object.entries(deployments).map(([n, a]) => [a.toLowerCase(), n]));
const problems = [];

const env = fs.readFileSync(path.join(ROOT, ENV_FILE), 'utf8');
for (const [name, variable] of Object.entries(ENV_VARS)) {
  const value = env.match(new RegExp(`^${variable}=(.*)$`, 'm'))?.[1].trim();
  if (value?.toLowerCase() !== deployments[name]?.toLowerCase()) {
    problems.push(`${ENV_FILE}: ${variable}=${value} — DEPLOYMENTS.md lists ${deployments[name]}`);
  }
}

const args = ['-C', ROOT, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'];
const tracked = execFileSync('git', args, { encoding: 'utf8' })
  .split('\0')
  .filter((f) => f && f !== SOURCE && fs.existsSync(path.join(ROOT, f)));
for (const file of tracked) {
  const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
  const isDoc = DOC_PATHS.some((p) => (p.endsWith('/') ? file.startsWith(p) : file === p));
  text.split('\n').forEach((line, i) => {
    for (const [address] of line.matchAll(ADDRESS)) {
      const name = deployed.get(address.toLowerCase());
      if (name && file !== ENV_FILE) {
        problems.push(`${file}:${i + 1}  ${address} (${name}) — name it via ${ENV_VARS[name]}`);
      } else if (!name && isDoc) {
        problems.push(`${file}:${i + 1}  ${address} is not a deployment in DEPLOYMENTS.md`);
      }
    }
  });
}

if (problems.length) {
  console.log(problems.join('\n'));
  console.log(`\n${problems.length} address problem(s).`);
  process.exit(1);
}
console.log(`addresses match DEPLOYMENTS.md; ${tracked.length} files scanned`);
