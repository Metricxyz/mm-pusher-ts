// SPDX-License-Identifier: MIT
/**
 * Codebook256 spread table — TS mirror of the contracts' Codebook256. The table, its
 * 0.01-bps units (10000 = 1%) and the reserved 0xFF/0xFF stall pair are specified in
 * docs/codebook.md. codebook.json is a verbatim copy of the oracle-contracts table,
 * refreshed only by tools/sync-contracts.mjs. Passing whole bps makes a spread 100x
 * too small before rounding (10 bp encodes as 12 units, 0.12 bp), which quotes the LP
 * inside the market.
 *
 * `encodeSpread` returns the lowest index of the saturated tail (251) for 10000, so it
 * never produces index 255; the stall pair is written only by `slot.ts`'s 'empty' lane.
 *
 * Purpose: encode/decode the one-byte spread fields packed into each slot lane
 * (see `slot.ts`), using the same 256-entry lookup table the on-chain contract
 * uses, so a locally-encoded spread decodes to the exact value the contract will
 * report back.
 *
 * What happens inside: `codebook.json` is imported as a plain JS array (via
 * `resolveJsonModule`) and re-exported as `CODEBOOK`; `decodeSpreadIndex` is
 * a direct table lookup, `encodeSpread` is a binary search for the smallest
 * index whose table value is >= the requested value (a spread must never be
 * UNDERSTATED, so encoding always rounds up to the next entry).
 *
 * Inputs/outputs/env: `decodeSpreadIndex(index: number): number`,
 * `encodeSpread(units: number): number` (both throw `RangeError` on
 * out-of-domain input); `CODEBOOK` (readonly number[]) and
 * `STALL_SENTINEL_INDEX` (255) are exported for callers that need the raw
 * table or the sentinel value directly (e.g. `slot.ts`'s empty-lane packing).
 * No env vars, no network I/O — purely local table lookups.
 *
 * Place in the package: no client/RPC/ABI dependency; consumed by `slot.ts`
 * for lane packing/unpacking and directly by scripts that validate spreads
 * (`scripts/03-push-once.ts`).
 */
import table from './codebook.json';

export const CODEBOOK: readonly number[] = table as number[];
/** Index 255 (0xFF). Paired on BOTH lane bytes it is the contract's stall marker. */
export const STALL_SENTINEL_INDEX = 255;

export function decodeSpreadIndex(index: number): number {
  if (!Number.isInteger(index) || index < 0 || index > 255) {
    throw new RangeError(`codebook: index ${index} out of [0, 255]`);
  }
  return CODEBOOK[index];
}

/**
 * Smallest index whose table value is >= `units` (a spread is never understated).
 * `units` are 0.01 bps — 100 = 1 bp, 10000 = 1% (the table's ceiling), NOT whole bps.
 */
export function encodeSpread(units: number): number {
  if (!Number.isInteger(units) || units < 0 || units > 10_000) {
    throw new RangeError(`codebook: spread ${units} (0.01-bps units) out of [0, 10000]`);
  }
  let lo = 0;
  let hi = CODEBOOK.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (CODEBOOK[mid] < units) lo = mid + 1;
    else hi = mid;
  }
  return lo; // lower-bound: for units == 10000 this is 251, never the 255 stall sentinel
}
