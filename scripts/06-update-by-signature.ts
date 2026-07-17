// SPDX-License-Identifier: MIT
/**
 * Relay path: the CREATOR signs the slot word offline; ANY key can submit it.
 * The word carries its own timestamp — a stale one makes updateBySignature return
 * false (no revert), so we simulate first and report honestly.
 *
 * Run: npx tsx scripts/06-update-by-signature.ts
 */
import { privateKeyToAccount } from 'viem/accounts';
import type { Address, Hex } from 'viem';
import { packSlotWord, type Lane } from '../src/compressed/slot.js';
import { feedIdOf } from '../src/compressed/feed-id.js';
import {
  readOracleData,
  signDigest,
  slotUpdateDigest,
  updateBySignature,
} from '../src/compressed/oracle.js';
import { envInt, requireEnv } from '../src/common/env.js';
import { makeClients } from '../src/common/clients.js';

const oracle = requireEnv('COMPRESSED_ORACLE_ADDRESS') as Address;
const slotIndex = envInt('SLOT_INDEX', 0);
const creator = privateKeyToAccount(requireEnv('CREATOR_PRIVATE_KEY') as Hex); // signs, does NOT send
const clients = await makeClients({
  rpcUrl: requireEnv('RPC_URL'),
  privateKey: requireEnv('PUSHER_PRIVATE_KEY') as Hex, // the relayer
});

const lanes: [Lane, Lane, Lane, Lane] = [
  { price: 6600000000000n, spread0Bps: 20, spread1Bps: 20 },
  'empty',
  'empty',
  'empty',
];
const timestampMs = BigInt(Date.now());
const word = BigInt(packSlotWord(lanes, timestampMs, slotIndex));

const digest = slotUpdateDigest(BigInt(clients.chainId), oracle, creator.address, word);
const signature = await signDigest(creator, digest);

const { accepted, receipt } = await updateBySignature(
  clients,
  oracle,
  creator.address,
  word,
  signature,
);
if (!accepted) {
  console.error('update rejected as stale (on-chain timestamp is newer) — nothing was sent');
  process.exit(1);
}
console.log(`relayed in tx ${receipt!.transactionHash}`);

const feedId = feedIdOf(creator.address, clients.chainId, slotIndex, 0);
const data = await readOracleData(clients.publicClient, oracle, feedId);
if (data.timestampMs !== timestampMs) {
  console.error(`FAILED: readback ts ${data.timestampMs} != ${timestampMs}`);
  process.exit(1);
}
console.log(`signed update verified: position 0 price ${data.price}, ts ${data.timestampMs}`);
