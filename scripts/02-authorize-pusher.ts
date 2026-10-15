// SPDX-License-Identifier: MIT
/**
 * OPTIONAL delegation step: lets a hot PUSHER key push into the CREATOR's namespace.
 * Without it a key pushes into its own namespace (zero-setup default).
 *
 * What happens: a provider-less `Wallet` for the pusher signs the `pusherConsentDigest`
 * as an EIP-191 personal message, with a deadline one hour ahead (each consent must carry
 * a later deadline than the last one this pusher gave this creator); the CREATOR sends
 * `allowPushers` with that signature; then `namespaceRemapping[pusher]` is read back and
 * must equal the creator. Revocation: the creator calls `removePushers([pusher])`, or the
 * pusher calls `revokePusher()`; the key then pushes into its own namespace again.
 *
 * Flags:
 *   --send  send allowPushers; without it the transaction is only simulated
 * Env:
 *   RPC_URL                    RPC endpoint of the target chain
 *   COMPRESSED_ORACLE_ADDRESS  CompressedOracleV1 address
 *   CREATOR_PRIVATE_KEY        creator key; sends allowPushers
 *   PUSHER_PRIVATE_KEY         pusher key; signs the consent, sends nothing here
 * Run: npx tsx --env-file=.env scripts/02-authorize-pusher.ts [--send]
 *
 * Place in the package: compressed lane, step 1 (optional) — run once before scripts
 * 03/04 when a separate hot pusher key pushes for a cold creator key.
 */
import { Wallet } from 'ethers';
import type { Address, Hex } from '../src/common/types.js';
import {
  allowPushers,
  pusherConsentDigest,
  readNamespaceRemapping,
  signDigest,
} from '../src/compressed/oracle.js';
import { requireEnv } from '../src/common/env.js';
import { makeClients } from '../src/common/clients.js';
import { dryRunNotice, sendRequested } from '../src/common/tx.js';

const send = sendRequested();
const oracle = requireEnv('COMPRESSED_ORACLE_ADDRESS') as Address;
const clients = await makeClients({
  rpcUrl: requireEnv('RPC_URL'),
  privateKey: requireEnv('CREATOR_PRIVATE_KEY') as Hex, // the CREATOR sends the tx
});
const pusher = new Wallet(requireEnv('PUSHER_PRIVATE_KEY') as Hex);
const creator = clients.wallet!.address;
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
const receipt = await allowPushers(clients, oracle, deadline, [pusher.address], [signature], send);
if (!receipt) {
  dryRunNotice('allowPushers');
  process.exit(0);
}

const mapped = await readNamespaceRemapping(clients.provider, oracle, pusher.address);
if (mapped.toLowerCase() !== creator.toLowerCase()) {
  console.error(`FAILED: namespaceRemapping[${pusher.address}] = ${mapped}, expected ${creator}`);
  process.exit(1);
}
console.log('delegation verified on-chain.');
