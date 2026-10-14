// SPDX-License-Identifier: MIT
/**
 * Local demo deploy for the compressed and Pyth lanes (anvil). NOT a production
 * script. The Chainlink lane has no offline deploy.
 *
 * Purpose: stand up one local instance of EACH oracle the TS package talks
 * to — CompressedOracleV1 and PythOracle behind a real PythLazer proxy
 * (mirroring how it's actually deployed) — so `demo/anvil-demo.sh` can drive
 * every script against a live chain without touching any real network.
 *
 * What happens: deploys from the vendored, pinned bytecode in
 * `demo/artifacts/` (see `demo/artifacts/SOURCE.json` for the contracts
 * commit it was built from) — so the demo needs anvil and nothing else:
 * CompressedOracleV1 directly; a PythLazer implementation +
 * TransparentUpgradeableProxy in front of it (PythLazer's constructor
 * disables initializers, so it only works behind a proxy), initialized with
 * the deployer as owner, and registers the address of
 * `src/pyth/lazer.ts`'s `DEMO_SIGNER_PRIVATE_KEY` as the trusted Lazer
 * signer (so `demo/build-demo-update.ts`'s locally-signed envelopes verify
 * against this proxy); deploys PythOracle wired to that proxy and funds it
 * with PYTH_FEE_FUND wei (covers ~1000 pushes at the 1-wei Lazer
 * verification fee each); finally prints a one-line JSON of the three
 * deployed addresses to stdout for the shell driver to parse.
 *
 * Env: RPC_URL, DEPLOY_PRIVATE_KEY
 * Output: one JSON line on stdout,
 * `{"compressedOracle":"0x..","pythOracle":"0x..","pythLazer":"0x.."}`.
 * Run: npx tsx demo/deploy-demo.ts
 *
 * Place in the package: invoked by `demo/anvil-demo.sh` right after anvil
 * comes up; its stdout is parsed to export
 * COMPRESSED_ORACLE_ADDRESS/PYTH_ORACLE_ADDRESS for every subsequent
 * `scripts/*.ts` invocation in the demo run.
 */
import { readFileSync } from 'node:fs';
import { Contract, ContractFactory, Interface, SigningKey, computeAddress } from 'ethers';
import type { InterfaceAbi, Wallet } from 'ethers';
import type { Hex } from '../src/common/types.js';
import { requireEnv } from '../src/common/env.js';
import { makeClients } from '../src/common/clients.js';
import { DEMO_SIGNER_PRIVATE_KEY } from '../src/pyth/lazer.js';

const MAX_TIME_DRIFT_SECONDS = 60n; // same as the contracts' own tests
const SIGNER_EXPIRES_AT = 3000000000000000n; // effectively never (same as tests)
const PYTH_FEE_FUND = 1000n; // wei; covers 1000 pushes at 1 wei each
// Lazer property ids the oracle requires: Price, Exponent, Confidence, FeedUpdateTimestamp
const PYTH_PROPERTIES = [0, 4, 5, 12];

interface Artifact {
  abi: InterfaceAbi;
  bytecode: Hex;
}

function artifact(name: string): Artifact {
  return JSON.parse(readFileSync(new URL(`./artifacts/${name}.json`, import.meta.url), 'utf8'));
}

async function deploy(name: string, deployer: Wallet, ...args: unknown[]): Promise<Contract> {
  const { abi, bytecode } = artifact(name);
  const c = await new ContractFactory(abi, bytecode, deployer).deploy(...args);
  await c.waitForDeployment();
  return c as Contract;
}

const { wallet } = await makeClients({
  rpcUrl: requireEnv('RPC_URL'),
  privateKey: requireEnv('DEPLOY_PRIVATE_KEY') as Hex,
});
const deployer = wallet!;

const compressed = await deploy(
  'CompressedOracleV1',
  deployer,
  deployer.address,
  MAX_TIME_DRIFT_SECONDS,
);

const lazerAbi = artifact('PythLazer').abi;
const lazerImpl = await deploy('PythLazer', deployer);
const init = new Interface(lazerAbi).encodeFunctionData('initialize', [deployer.address]);
const lazerProxy = await deploy(
  'TransparentUpgradeableProxy',
  deployer,
  await lazerImpl.getAddress(),
  deployer.address,
  init,
);
const lazer = new Contract(await lazerProxy.getAddress(), lazerAbi, deployer);
const demoSigner = computeAddress(new SigningKey(DEMO_SIGNER_PRIVATE_KEY).publicKey);
await (await lazer.getFunction('updateTrustedSigner')(demoSigner, SIGNER_EXPIRES_AT)).wait();

const pyth = await deploy(
  'PythOracle',
  deployer,
  deployer.address,
  await lazer.getAddress(),
  MAX_TIME_DRIFT_SECONDS,
  PYTH_PROPERTIES,
);
const fund = await deployer.sendTransaction({ to: await pyth.getAddress(), value: PYTH_FEE_FUND });
if ((await fund.wait())?.status !== 1) throw new Error('funding PythOracle failed');

console.log(
  JSON.stringify({
    compressedOracle: await compressed.getAddress(),
    pythOracle: await pyth.getAddress(),
    pythLazer: await lazer.getAddress(),
  }),
);
