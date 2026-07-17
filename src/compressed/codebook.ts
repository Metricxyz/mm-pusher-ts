// SPDX-License-Identifier: MIT
/**
 * Codebook256 spread table — TS mirror of contracts/oracles/utils/Codebook256.sol.
 * codebook.json is a committed copy of the canonical source
 * contracts/oracles/compressed/codebook/'spread [0 .. 10000].json'; a vitest guard
 * asserts content equality, so the two cannot drift.
 *
 * The table is NON-decreasing: strictly increasing up to index 251, then constant
 * 10000 for indices 251..255. Index 255 (0xFF) doubles as the contract's empty-lane
 * sentinel (s0 == s1 == 0xFF => the lane reads as never-pushed), so the encoder
 * NEVER returns it — 10000 bps encodes as index 251.
 *
 * Purpose: encode/decode the one-byte "spread in bps" fields packed into each
 * slot lane (see `slot.ts`), using the same 256-entry lookup table the
 * on-chain contract uses, so a locally-encoded spread decodes to the exact
 * bps value the contract will report back.
 *
 * What happens inside: `codebook.json` is imported as a plain JS array (via
 * `resolveJsonModule`) and re-exported as `CODEBOOK`; `decodeSpreadIndex` is
 * a direct table lookup, `encodeSpreadBps` is a binary search for the
 * smallest index whose table value is >= the requested bps (a spread must
 * never be UNDERSTATED, so encoding always rounds up to the next entry).
 *
 * Inputs/outputs/env: `decodeSpreadIndex(index: number): number`,
 * `encodeSpreadBps(bps: number): number` (both throw `RangeError` on
 * out-of-domain input); `CODEBOOK` (readonly number[]) and
 * `EMPTY_SENTINEL_INDEX` (255) are exported for callers that need the raw
 * table or the sentinel value directly (e.g. `slot.ts`'s empty-lane packing).
 * No env vars, no network I/O — purely local table lookups.
 *
 * Place in the package: no client/RPC/ABI dependency, unaffected by the
 * ethers v6 client-library migration (header doc expanded here only);
 * consumed by `slot.ts` for lane packing/unpacking and directly by scripts
 * that display or validate spreads (e.g. `scripts/03-push-once.ts`).
 */
import table from './codebook.json';

export const CODEBOOK: readonly number[] = table as number[];
export const EMPTY_SENTINEL_INDEX = 255;

export function decodeSpreadIndex(index: number): number {
  if (!Number.isInteger(index) || index < 0 || index > 255) {
    throw new RangeError(`codebook: index ${index} out of [0, 255]`);
  }
  return CODEBOOK[index];
}

/** Smallest index whose table value is >= bps (a spread is never understated). */
export function encodeSpreadBps(bps: number): number {
  if (!Number.isInteger(bps) || bps < 0 || bps > 10_000) {
    throw new RangeError(`codebook: spread ${bps} bps out of [0, 10000]`);
  }
  let lo = 0;
  let hi = CODEBOOK.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (CODEBOOK[mid] < bps) lo = mid + 1;
    else hi = mid;
  }
  return lo; // lower-bound: for bps == 10000 this is 251, never 255
}
