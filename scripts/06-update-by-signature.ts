// SPDX-License-Identifier: MIT
/**
 * Relay path: the CREATOR signs the slot word offline; ANY key can submit it.
 * The word carries its own timestamp — a stale one makes updateBySignature return
 * false (no revert), so the script checks that first with a static call. The signed
 * digest is specified in docs/oracle-packet-structure.md ("Signature payload").
 *
 * Purpose: demonstrate the "creator signs, a relayer submits" alternative to scripts
 * 03/04's direct push — for a creator key that stays offline and only signs.
 *
 * What happens: a provider-less `Wallet` for the creator packs one lane into a slot
 * word timed with `pushTimestampMs` and signs its `slotUpdateDigest`; the PUSHER-connected
 * `Clients` checks with a static call that the word would be accepted, submits `updateBySignature`, and reads
 * position 0 back to confirm the timestamp landed.
 *
 * Flags:
 *   --send  send updateBySignature; without it the transaction is only simulated
 * Env:
 *   RPC_URL                    RPC endpoint of the target chain
 *   COMPRESSED_ORACLE_ADDRESS  CompressedOracleV1 address
 *   CREATOR_PRIVATE_KEY        creator key; signs the word, sends nothing
 *   PUSHER_PRIVATE_KEY         relayer key; sends updateBySignature
 *   SLOT_INDEX                 slot (0-255) inside the creator's namespace (default 0)
 * Run: npx tsx --env-file=.env scripts/06-update-by-signature.ts [--send]
 *
 * Place in the package: compressed lane, alternative write path to scripts 03/04 —
 * exercised by `demo/anvil-demo.sh` as its own scenario.
 */
import { Wallet } from 'ethers';
import type { Address, Hex } from '../src/common/types.js';
import { packSlotWord, type Lane } from '../src/compressed/slot.js';
import { feedIdOf } from '../src/compressed/feed-id.js';
import {
  pushTimestampMs,
  readOracleData,
  signDigest,
  slotUpdateDigest,
  updateBySignature,
} from '../src/compressed/oracle.js';
import { envInt, requireEnv } from '../src/common/env.js';
import { makeClients } from '../src/common/clients.js';
import { dryRunNotice, sendRequested } from '../src/common/tx.js';

const oracle = requireEnv('COMPRESSED_ORACLE_ADDRESS') as Address;
const slotIndex = envInt('SLOT_INDEX', 0);
const creator = new Wallet(requireEnv('CREATOR_PRIVATE_KEY') as Hex); // signs, does NOT send
const clients = await makeClients({
  rpcUrl: requireEnv('RPC_URL'),
  privateKey: requireEnv('PUSHER_PRIVATE_KEY') as Hex, // the relayer
});

const lanes: [Lane, Lane, Lane, Lane] = [
  { price: 6600000000000n, spread0: 2000, spread1: 2000 }, // 0.01-bps units: 2000 = 20 bp
  'empty',
  'empty',
  'empty',
];
const timestampMs = await pushTimestampMs(clients.provider);
const word = BigInt(packSlotWord(lanes, timestampMs, slotIndex));

const digest = slotUpdateDigest(BigInt(clients.chainId), oracle, creator.address, word);
const signature = await signDigest(creator, digest);

const { accepted, receipt } = await updateBySignature(
  clients,
  oracle,
  creator.address,
  word,
  signature,
  sendRequested(),
);
if (!accepted) {
  console.error('update rejected as stale (on-chain timestamp is newer) — nothing was sent');
  process.exit(1);
}
if (!receipt) {
  dryRunNotice('updateBySignature');
  process.exit(0);
}
console.log(`relayed in tx ${receipt.hash}`);

const feedId = feedIdOf(creator.address, clients.chainId, slotIndex, 0);
const data = await readOracleData(clients.provider, oracle, feedId);
if (data.timestampMs !== timestampMs) {
  console.error(`FAILED: readback ts ${data.timestampMs} != ${timestampMs}`);
  process.exit(1);
}
console.log(`signed update verified: position 0 price ${data.price}, ts ${data.timestampMs}`);
