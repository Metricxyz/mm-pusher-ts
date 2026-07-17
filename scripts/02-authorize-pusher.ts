// SPDX-License-Identifier: MIT
/**
 * OPTIONAL delegation step: lets a hot PUSHER key push into the CREATOR's namespace.
 * Without it a key simply pushes into its own namespace (zero-setup default).
 * The pusher signs an EIP-191 consent (with a mandatory deadline); the CREATOR sends
 * allowPushers. Verifies namespaceRemapping[pusher] == creator afterwards.
 *
 * Env: RPC_URL, COMPRESSED_ORACLE_ADDRESS, CREATOR_PRIVATE_KEY, PUSHER_PRIVATE_KEY
 * Run: npx tsx scripts/02-authorize-pusher.ts
 */
import { privateKeyToAccount } from 'viem/accounts';
import type { Address, Hex } from 'viem';
import {
  allowPushers,
  pusherConsentDigest,
  readNamespaceRemapping,
  signDigest,
} from '../src/compressed/oracle.js';
import { requireEnv } from '../src/common/env.js';
import { makeClients } from '../src/common/clients.js';

const oracle = requireEnv('COMPRESSED_ORACLE_ADDRESS') as Address;
const clients = await makeClients({
  rpcUrl: requireEnv('RPC_URL'),
  privateKey: requireEnv('CREATOR_PRIVATE_KEY') as Hex, // the CREATOR sends the tx
});
const pusher = privateKeyToAccount(requireEnv('PUSHER_PRIVATE_KEY') as Hex);
const creator = clients.account!.address;
const deadline = BigInt(Math.floor(Date.now() / 1000) + 3600); // consent valid 1h

const digest = pusherConsentDigest(
  BigInt(clients.chainId),
  oracle,
  deadline,
  pusher.address,
  creator,
);
const signature = await signDigest(pusher, digest); // signed by the PUSHER (consent)

console.log(`delegating pusher ${pusher.address} -> creator namespace ${creator} ...`);
await allowPushers(clients, oracle, deadline, [pusher.address], [signature]);

const mapped = await readNamespaceRemapping(clients.publicClient, oracle, pusher.address);
if (mapped.toLowerCase() !== creator.toLowerCase()) {
  console.error(`FAILED: namespaceRemapping[${pusher.address}] = ${mapped}, expected ${creator}`);
  process.exit(1);
}
console.log('delegation verified on-chain.');
