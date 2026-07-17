// SPDX-License-Identifier: MIT
/**
 * Negative case: a word with an OLDER timestamp must be SILENTLY ignored by the
 * contract (tx succeeds, storage unchanged). Pushes fresh, then pushes stale,
 * asserts the fresh state survived.
 * Env: RPC_URL, COMPRESSED_ORACLE_ADDRESS, PUSHER_PRIVATE_KEY, SLOT_INDEX, [CREATOR_ADDRESS]
 */
import type { Address, Hex } from 'viem';
import { packSlotWord, type Lane } from '../src/compressed/slot.js';
import { feedIdOf } from '../src/compressed/feed-id.js';
import { pushSlots, readOracleData } from '../src/compressed/oracle.js';
import { envInt, envOr, requireEnv } from '../src/common/env.js';
import { makeClients } from '../src/common/clients.js';

const oracle = requireEnv('COMPRESSED_ORACLE_ADDRESS') as Address;
const slotIndex = envInt('SLOT_INDEX', 0);
const clients = await makeClients({
  rpcUrl: requireEnv('RPC_URL'),
  privateKey: requireEnv('PUSHER_PRIVATE_KEY') as Hex,
});
const creator = envOr('CREATOR_ADDRESS', clients.account!.address) as Address;

const fresh: [Lane, Lane, Lane, Lane] = [
  { price: 7000000000000n, spread0Bps: 10, spread1Bps: 10 },
  'empty',
  'empty',
  'empty',
];
const stale: [Lane, Lane, Lane, Lane] = [
  { price: 1n, spread0Bps: 0, spread1Bps: 0 },
  'empty',
  'empty',
  'empty',
];
const tFresh = BigInt(Date.now());
const tStale = tFresh - 60_000n;

await pushSlots(clients, oracle, [packSlotWord(fresh, tFresh, slotIndex)]);
const staleReceipt = await pushSlots(clients, oracle, [packSlotWord(stale, tStale, slotIndex)]);
console.log(
  `stale push tx ${staleReceipt.transactionHash} succeeded (as expected — silently ignored)`,
);

const feedId = feedIdOf(creator, clients.chainId, slotIndex, 0);
const data = await readOracleData(clients.publicClient, oracle, feedId);
if (data.timestampMs !== tFresh || data.price === 1n) {
  console.error('FAILED: stale word was NOT ignored', data);
  process.exit(1);
}
console.log(`stale-ignore semantics verified: on-chain ts ${data.timestampMs} == fresh ${tFresh}`);
