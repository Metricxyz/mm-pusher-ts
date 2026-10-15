// SPDX-License-Identifier: MIT
/**
 * PRODUCTION SKELETON — continuous compressed-lane pusher.
 *
 * Replace SyntheticRandomWalk with your market-data source: implement PriceSource.
 * The loop owns the mechanics the format requires (docs/oracle-packet-structure.md):
 * full-slot state on every push and strictly increasing timestamps; plus sequential
 * nonce handling (send -> await receipt -> next), retry with exponential backoff and
 * graceful shutdown.
 *
 * CADENCE IS YOUR BUSINESS LOGIC: this skeleton pushes every PUSH_INTERVAL_MS.
 * Replace the fixed interval with your own deviation/cadence policy.
 *
 * What happens: on every tick, pulls the full 4-lane state from `PriceSource` and takes
 * `pushTimestampMs`; when that is not newer than the last sent timestamp (no newer
 * block yet), it waits and retries, so timestamps strictly increase and stay within the
 * block-time cap. Then it packs and pushes the word, and — with VERIFY_READBACK=1 — reads
 * position 0 back and logs an ignored push (the loop keeps running). On failure, backs off
 * exponentially (capped at 30s) and logs `describeRevert(err)`; after 5 consecutive failures it hits the alert hook point (wire
 * your own paging there).
 *
 * Flags:
 *   --send  send the pushes; without it every push is only simulated
 * Env:
 *   RPC_URL                    RPC endpoint of the target chain
 *   COMPRESSED_ORACLE_ADDRESS  CompressedOracleV1 address
 *   PUSHER_PRIVATE_KEY         key that sends the pushes
 *   SLOT_INDEX                 slot (0-255) inside the namespace (default 0)
 *   CREATOR_ADDRESS            namespace the words land in, for the readback (default: the
 *                              pusher's own address)
 *   PUSH_INTERVAL_MS           pause between pushes in ms (default 5000)
 *   MAX_ITERATIONS             stop after this many push attempts; 0 = run until SIGINT/SIGTERM
 *                              (default 0)
 *   VERIFY_READBACK            1 = read position 0 back after every sent push (default 0)
 * Run: npx tsx --env-file=.env scripts/04-run-pusher.ts [--send]
 *
 * Place in the package: compressed lane, the production-shaped counterpart to script 03's
 * one-shot walkthrough; `demo/anvil-demo.sh` runs it bounded (`MAX_ITERATIONS=2`).
 */
import type { Address, Hex } from '../src/common/types.js';
import { packSlotWord, type Lane } from '../src/compressed/slot.js';
import { feedIdOf } from '../src/compressed/feed-id.js';
import { pushSlots, pushTimestampMs, readOracleData } from '../src/compressed/oracle.js';
import { envInt, envOr, requireEnv } from '../src/common/env.js';
import { makeClients } from '../src/common/clients.js';
import { describeRevert } from '../src/common/errors.js';
import { sendRequested } from '../src/common/tx.js';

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
      // 0.01-bps units: 1000 = 10 bp, 2500 = 25 bp (docs/codebook.md)
      { price: this.p0, spread0: 1000, spread1: 2500 },
      { price: this.p1, spread0: 1500, spread1: 3000 },
      'empty',
      'empty',
    ];
  }
}

const send = sendRequested();
const oracle = requireEnv('COMPRESSED_ORACLE_ADDRESS') as Address;
const slotIndex = envInt('SLOT_INDEX', 0);
const intervalMs = envInt('PUSH_INTERVAL_MS', 5000);
const maxIterations = envInt('MAX_ITERATIONS', 0);
const verifyReadback = envOr('VERIFY_READBACK', '0') === '1';
const clients = await makeClients({
  rpcUrl: requireEnv('RPC_URL'),
  privateKey: requireEnv('PUSHER_PRIVATE_KEY') as Hex,
});
const creator = envOr('CREATOR_ADDRESS', clients.wallet!.address) as Address;
const source: PriceSource = new SyntheticRandomWalk();

let stopping = false;
process.on('SIGINT', () => (stopping = true));
process.on('SIGTERM', () => (stopping = true));

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let lastTimestampMs = 0n;
let consecutiveFailures = 0;
let iteration = 0;

console.log(
  `${send ? 'pushing' : 'dry run: simulating pushes to'} slot ${slotIndex} of namespace ${creator} ` +
    `every ${intervalMs}ms (chain ${clients.chainId})`,
);
while (!stopping && (maxIterations === 0 || iteration < maxIterations)) {
  try {
    const lanes = await source.next();
    // Strictly increasing and within pushTimestampMs's block-time cap: until a newer block
    // raises the cap above the last pushed timestamp, wait instead of pushing.
    const timestampMs = await pushTimestampMs(clients.provider);
    if (timestampMs <= lastTimestampMs) {
      await sleep(Math.min(intervalMs, 1000));
      continue;
    }
    iteration += 1;
    const word = packSlotWord(lanes, timestampMs, slotIndex);
    const receipt = await pushSlots(clients, oracle, [word], send); // sequential: awaits the receipt
    if (receipt) lastTimestampMs = timestampMs; // a simulation leaves the stored slot unchanged
    consecutiveFailures = 0;
    console.log(
      receipt
        ? `[${iteration}] pushed ts=${timestampMs} tx=${receipt.hash}`
        : `[${iteration}] simulated ts=${timestampMs} (nothing sent)`,
    );

    if (receipt && verifyReadback) {
      const feedId = feedIdOf(creator, clients.chainId, slotIndex, 0);
      const data = await readOracleData(clients.provider, oracle, feedId);
      if (data.timestampMs !== timestampMs) {
        // a word that is not strictly newer is ignored on-chain — surface it here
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
      // HOOK POINT: wire your alerting here
      console.error('ALERT: compressed pusher failing repeatedly');
    }
    await sleep(backoffMs);
  }
}
console.log('pusher stopped cleanly.');
