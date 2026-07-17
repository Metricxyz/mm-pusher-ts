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
