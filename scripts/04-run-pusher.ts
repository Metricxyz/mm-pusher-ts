// SPDX-License-Identifier: MIT
/**
 * PRODUCTION SKELETON — continuous compressed-lane pusher.
 *
 * Replace SyntheticRandomWalk with your market-data source: implement PriceSource.
 * The loop owns the non-negotiable mechanics: full-slot state (the slot is always
 * overwritten whole), strictly monotonic timestamps, sequential nonce handling
 * (send -> await receipt -> next), retry with exponential backoff, graceful shutdown.
 *
 * CADENCE IS YOUR BUSINESS LOGIC: this skeleton pushes every PUSH_INTERVAL_MS.
 * Replace the fixed interval with your own deviation/cadence policy.
 *
 * Run: npx tsx scripts/04-run-pusher.ts
 */
import type { Address, Hex } from 'viem';
import { packSlotWord, type Lane } from '../src/compressed/slot.js';
import { feedIdOf } from '../src/compressed/feed-id.js';
import { pushSlots, readOracleData } from '../src/compressed/oracle.js';
import { envInt, envOr, requireEnv } from '../src/common/env.js';
import { makeClients } from '../src/common/clients.js';
import { describeRevert } from '../src/common/errors.js';

/** Implement this with your market data. Return the full 4-lane state of the slot. */
export interface PriceSource {
  next(): Promise<[Lane, Lane, Lane, Lane]>;
}

/** Demo source: a random walk around two synthetic pairs. REPLACE IN PRODUCTION. */
class SyntheticRandomWalk implements PriceSource {
  private p0 = 6543212345678n;
  private p1 = 350012345678n;
  async next(): Promise<[Lane, Lane, Lane, Lane]> {
    const drift = () => BigInt(Math.floor((Math.random() - 0.5) * 1e6));
    this.p0 += drift();
    this.p1 += drift();
    return [
      { price: this.p0, spread0Bps: 10, spread1Bps: 25 },
      { price: this.p1, spread0Bps: 15, spread1Bps: 30 },
      'empty',
      'empty',
    ];
  }
}

const oracle = requireEnv('COMPRESSED_ORACLE_ADDRESS') as Address;
const slotIndex = envInt('SLOT_INDEX', 0);
const intervalMs = envInt('PUSH_INTERVAL_MS', 5000);
const maxIterations = envInt('MAX_ITERATIONS', 0);
const verifyReadback = envOr('VERIFY_READBACK', '0') === '1';
const clients = await makeClients({
  rpcUrl: requireEnv('RPC_URL'),
  privateKey: requireEnv('PUSHER_PRIVATE_KEY') as Hex,
});
const creator = envOr('CREATOR_ADDRESS', clients.account!.address) as Address;
const source: PriceSource = new SyntheticRandomWalk();

let stopping = false;
process.on('SIGINT', () => (stopping = true));
process.on('SIGTERM', () => (stopping = true));

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let lastTimestampMs = 0n;
let consecutiveFailures = 0;
let iteration = 0;

console.log(
  `pushing slot ${slotIndex} of namespace ${creator} every ${intervalMs}ms (chain ${clients.chainId})`,
);
while (!stopping && (maxIterations === 0 || iteration < maxIterations)) {
  iteration += 1;
  try {
    const lanes = await source.next();
    // strictly monotonic: never reuse or decrease the slot timestamp
    const now = BigInt(Date.now());
    const timestampMs = now > lastTimestampMs ? now : lastTimestampMs + 1n;
    const word = packSlotWord(lanes, timestampMs, slotIndex);
    const receipt = await pushSlots(clients, oracle, [word]); // sequential: awaits the receipt
    lastTimestampMs = timestampMs;
    consecutiveFailures = 0;
    console.log(`[${iteration}] pushed ts=${timestampMs} tx=${receipt.transactionHash}`);

    if (verifyReadback) {
      const feedId = feedIdOf(creator, clients.chainId, slotIndex, 0);
      const data = await readOracleData(clients.publicClient, oracle, feedId);
      if (data.timestampMs !== timestampMs) {
        // an older word is silently ignored on-chain — surface it here
        console.error(
          `[${iteration}] READBACK STALE: on-chain ts ${data.timestampMs} != pushed ${timestampMs}`,
        );
      }
    }
    await sleep(intervalMs);
  } catch (err) {
    consecutiveFailures += 1;
    const backoffMs = Math.min(30_000, 1000 * 2 ** Math.min(consecutiveFailures, 5));
    console.error(
      `[${iteration}] push failed (${consecutiveFailures} in a row), retrying in ${backoffMs}ms: ${describeRevert(err)}`,
    );
    if (consecutiveFailures >= 5) {
      // HOOK POINT: wire your alerting here (pager, telegram, ...)
      console.error('ALERT: compressed pusher failing repeatedly');
    }
    await sleep(backoffMs);
  }
}
console.log('pusher stopped cleanly.');
