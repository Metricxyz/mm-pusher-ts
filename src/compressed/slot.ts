// SPDX-License-Identifier: MIT
/**
 * 32-byte slot word codec for CompressedOracleV1. The word layout is specified in
 * docs/oracle-packet-structure.md ("Slot word").
 *
 * The slot is overwritten whole, so callers supply all four lanes on every push and
 * pass 'empty' for an unused position. 'empty' packs the stall sentinel pair
 * (s0 = s1 = 0xFF, docs/slot-structure.md "Default state"); `unpackSlotWord` reports
 * such a lane as `getOracleData()` does: price 0, spreads 65535.
 *
 * Purpose: this is the ONE encoder that produces the raw calldata word the
 * compressed oracle's `fallback()` accepts — there is no Solidity function
 * selector for pushing, so this byte layout IS the integration contract with
 * `CompressedOracleV1`.
 *
 * What happens inside: `packSlotWord` composes the 256-bit word with plain
 * bigint shifts/ORs (calling out to `u64x32.ts` for the per-lane price and
 * `codebook.ts` for the per-lane spread bytes); `unpackSlotWord` is its exact
 * inverse, used by tests and by anything that wants to inspect a word before
 * pushing it.
 *
 * Inputs/outputs/env: `packSlotWord(lanes, timestampMs, slotId): Hex`,
 * `unpackSlotWord(word: Hex): { lanes, timestampMs, slotId }`. `packSlotWord`
 * validates its numeric ranges and throws `RangeError` on overflow;
 * `unpackSlotWord` reads the fields of any 256-bit word. No env vars, no
 * network I/O — pure encoding.
 *
 * Place in the package: consumed by scripts 03, 04, 06 and
 * `demo/assert-stale-ignored.ts` to build the words `pushSlots`/
 * `updateBySignature` in `oracle.ts` send on-chain.
 */
import type { Hex } from '../common/types.js';
import { decodeU64x32, encodeU64x32 } from './u64x32.js';
import { decodeSpreadIndex, STALL_SENTINEL_INDEX, encodeSpread } from './codebook.js';

/** Spreads are in 0.01-bps units (100 = 1 bp; docs/codebook.md), not whole bps. */
export type Lane = { price: bigint; spread0: number; spread1: number } | 'empty';

export interface UnpackedLane {
  empty: boolean;
  pRaw: number;
  s0: number;
  s1: number;
  price: bigint;
  spread0: number;
  spread1: number;
}

const TS_MAX = (1n << 56n) - 1n;
const SENTINEL = BigInt(STALL_SENTINEL_INDEX);
/** What getOracleData() reports for a 0xFF/0xFF lane — the value is NOT in the slot word. */
const STALL_SPREAD = 65_535;

export function packSlotWord(
  lanes: readonly [Lane, Lane, Lane, Lane],
  timestampMs: bigint,
  slotId: number,
): Hex {
  if (timestampMs < 0n || timestampMs > TS_MAX) {
    throw new RangeError(`slot: timestampMs ${timestampMs} out of uint56`);
  }
  if (!Number.isInteger(slotId) || slotId < 0 || slotId > 255) {
    throw new RangeError(`slot: slotId ${slotId} out of [0, 255]`);
  }
  let word = (timestampMs << 8n) | BigInt(slotId);
  lanes.forEach((lane, i) => {
    let bits: bigint;
    if (lane === 'empty') {
      bits = (SENTINEL << 8n) | SENTINEL; // p = 0, s0 = s1 = 0xFF
    } else {
      const p = BigInt(encodeU64x32(lane.price));
      const s0 = BigInt(encodeSpread(lane.spread0));
      const s1 = BigInt(encodeSpread(lane.spread1));
      bits = (p << 16n) | (s0 << 8n) | s1;
    }
    word |= bits << BigInt(208 - 48 * i);
  });
  return `0x${word.toString(16).padStart(64, '0')}`;
}

export function unpackSlotWord(word: Hex): {
  lanes: UnpackedLane[];
  timestampMs: bigint;
  slotId: number;
} {
  const raw = BigInt(word);
  const lanes: UnpackedLane[] = [];
  for (let i = 0; i < 4; i++) {
    const bits = (raw >> BigInt(208 - 48 * i)) & ((1n << 48n) - 1n);
    const pRaw = Number(bits >> 16n);
    const s0 = Number((bits >> 8n) & 0xffn);
    const s1 = Number(bits & 0xffn);
    const empty = s0 === STALL_SENTINEL_INDEX && s1 === STALL_SENTINEL_INDEX;
    lanes.push(
      empty
        ? // Mirror getOracleData: a 0xFF/0xFF lane reports the stall sentinel.
          { empty, pRaw, s0, s1, price: 0n, spread0: STALL_SPREAD, spread1: STALL_SPREAD }
        : {
            empty,
            pRaw,
            s0,
            s1,
            price: decodeU64x32(pRaw),
            spread0: decodeSpreadIndex(s0),
            spread1: decodeSpreadIndex(s1),
          },
    );
  }
  return { lanes, timestampMs: (raw >> 8n) & TS_MAX, slotId: Number(raw & 0xffn) };
}
