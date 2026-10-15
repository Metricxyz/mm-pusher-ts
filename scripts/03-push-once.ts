// SPDX-License-Identifier: MIT
/**
 * EDUCATIONAL walkthrough — one full compressed-lane push, verified end to end.
 *
 * Read docs/oracle-packet-structure.md first: the slot is overwritten whole, and a word
 * that is not strictly newer than the stored slot is ignored without a revert — a
 * successful transaction can leave the feeds unchanged, which is why this script reads
 * every position back. Unused positions are passed as 'empty' (`src/compressed/slot.ts`).
 *
 * What happens: encodes two live lanes + two empty ones into a single slot word
 * (`packSlotWord`) timed with `pushTimestampMs`, prints the quantized prices and spreads
 * the word carries, pushes it (`pushSlots`), then reads every one of the 4 positions back
 * and asserts they decode to exactly what was pushed (accounting for U64x32's price
 * quantization and the codebook's spread rounding).
 *
 * Flags:
 *   --send  send the push and read it back; without it the push is only simulated
 * Env:
 *   RPC_URL                    RPC endpoint of the target chain
 *   COMPRESSED_ORACLE_ADDRESS  CompressedOracleV1 address
 *   PUSHER_PRIVATE_KEY         key that sends the push
 *   SLOT_INDEX                 slot (0-255) inside the namespace (default 0)
 *   CREATOR_ADDRESS            namespace the words land in, for the readback (default: the
 *                              pusher's own address; set it when script 02 delegated the key)
 * Run: npx tsx --env-file=.env scripts/03-push-once.ts [--send]
 *
 * Place in the package: compressed lane, step 2 — the one-shot counterpart to script 04's
 * continuous loop; `npm run demo` runs it against a local anvil chain.
 */
import type { Address, Hex } from '../src/common/types.js';
import { packSlotWord, unpackSlotWord, type Lane } from '../src/compressed/slot.js';
import { quantizeU64x32 } from '../src/compressed/u64x32.js';
import { decodeSpreadIndex, encodeSpread } from '../src/compressed/codebook.js';
import { feedIdOf } from '../src/compressed/feed-id.js';
import { pushSlots, pushTimestampMs, readOracleData } from '../src/compressed/oracle.js';
import { envInt, envOr, requireEnv } from '../src/common/env.js';
import { makeClients } from '../src/common/clients.js';
import { dryRunNotice, sendRequested } from '../src/common/tx.js';

const send = sendRequested();
const oracle = requireEnv('COMPRESSED_ORACLE_ADDRESS') as Address;
const slotIndex = envInt('SLOT_INDEX', 0);
const clients = await makeClients({
  rpcUrl: requireEnv('RPC_URL'),
  privateKey: requireEnv('PUSHER_PRIVATE_KEY') as Hex,
});
// Whose namespace do the words land in? The creator's, if this key was delegated
// via allowPushers (script 02); otherwise the pusher's own address.
const creator = envOr('CREATOR_ADDRESS', clients.wallet!.address) as Address;

// ── 1. the prices this MM wants to publish: 1e8-scaled integers, spreads in 0.01-bps units
//       (100 = 1 bp; docs/codebook.md) ──
const lanes: [Lane, Lane, Lane, Lane] = [
  { price: 6543212345678n, spread0: 1000, spread1: 2500 }, // position 0, BTC/USD ~65432.12, 10/25 bp
  { price: 350012345678n, spread0: 1500, spread1: 3000 }, //  position 1, ETH/USD ~3500.12, 15/30 bp
  'empty', //                                                    position 2 unused
  'empty', //                                                    position 3 unused
];
const timestampMs = await pushTimestampMs(clients.provider);

// Absolute, hand-checked expectations: what the CHAIN must report for the lanes above (the codebook
// rounds UP to the next entry, so these sit slightly above the requested value — a spread is never
// understated). They are hard-coded so that a units error in the codec shows up as a mismatch.
const EXPECTED = [
  { spread0: 1008, spread1: 2578 }, // 10.08 bp / 25.78 bp
  { spread0: 1528, spread1: 3028 }, // 15.28 bp / 30.28 bp
];

// ── 2. encode: U64x32 quantizes the price (round-down), the codebook rounds spreads UP ──
const word = packSlotWord(lanes, timestampMs, slotIndex);
console.log(`slot word: ${word} (ts ${timestampMs})`);
unpackSlotWord(word).lanes.forEach((q, pos) => {
  const lane = lanes[pos];
  if (lane === 'empty') console.log(`  position ${pos}: empty`);
  else
    console.log(
      `  position ${pos}: price ${q.price} (requested ${lane.price}), ` +
        `spreads ${q.spread0}/${q.spread1} (requested ${lane.spread0}/${lane.spread1}, 0.01-bps)`,
    );
});

// ── 3. push: raw calldata straight to the oracle address (its fallback() is the entry point) ──
const receipt = await pushSlots(clients, oracle, [word], send);
if (!receipt) {
  dryRunNotice('the push');
  process.exit(0);
}
console.log(`pushed in tx ${receipt.hash} (gas ${receipt.gasUsed})`);

// ── 4. read back and verify EXACTLY what a consumer will see ──
let failed = false;
for (let pos = 0; pos < 4; pos++) {
  const lane = lanes[pos];
  const feedId = feedIdOf(creator, clients.chainId, slotIndex, pos);
  const data = await readOracleData(clients.provider, oracle, feedId);
  if (lane === 'empty') {
    // an 'empty' lane reads back as the stall sentinel (docs/slot-structure.md, "Default state")
    if (
      data.price !== 0n ||
      data.timestampMs !== 0n ||
      data.spread0 !== 0xffff ||
      data.spread1 !== 0xffff
    ) {
      console.error(`position ${pos}: expected empty-sentinel readback, got`, data);
      failed = true;
    }
    continue;
  }
  const wantPrice = quantizeU64x32(lane.price);
  // Two independent expectations, both must hold: the round-trip through our own codec (catches a
  // table drift) AND the absolute pin above (catches a units drift, which the round-trip cannot).
  const wantS0 = decodeSpreadIndex(encodeSpread(lane.spread0));
  const wantS1 = decodeSpreadIndex(encodeSpread(lane.spread1));
  if (wantS0 !== EXPECTED[pos].spread0 || wantS1 !== EXPECTED[pos].spread1) {
    console.error(`position ${pos}: codec disagrees with the absolute pin — spread units drifted`, {
      codec: { wantS0, wantS1 },
      pinned: EXPECTED[pos],
    });
    failed = true;
    continue;
  }
  const ok =
    data.price === wantPrice &&
    data.spread0 === wantS0 &&
    data.spread1 === wantS1 &&
    data.timestampMs === timestampMs;
  if (!ok) {
    console.error(`position ${pos}: readback mismatch`, {
      want: { wantPrice, wantS0, wantS1, timestampMs },
      got: data,
    });
    failed = true;
  } else {
    console.log(
      `position ${pos} verified: price ${data.price} (quantization error ${lane.price - wantPrice}), ` +
        `spreads ${data.spread0}/${data.spread1} (0.01-bps), ts ${data.timestampMs}`,
    );
  }
}
process.exit(failed ? 1 : 0);
