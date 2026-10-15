// SPDX-License-Identifier: MIT
/**
 * U64x32 pseudo-float codec — TS mirror of the contracts' U64x32 decoder. The format is
 * specified in docs/u64x32.md. `encodeU64x32` picks the smallest exponent whose
 * mantissa fits 27 bits; the bits shifted out are lost.
 *
 * Purpose: the precision loss happens in this encoder. Decoding locally predicts
 * what a pushed price will read back as (`quantizeU64x32`) before spending gas
 * on it.
 *
 * What happens inside: pure bigint/number bit-twiddling — no ABI encoding,
 * no RPC, no cryptography. `encodeU64x32` halves the mantissa and bumps the
 * exponent until the mantissa fits; `decodeU64x32` mirrors `U64x32.decode`,
 * giving the price `getOracleData` returns for the packed word.
 *
 * Inputs/outputs/env: `encodeU64x32(bigint): number` (a packed uint32),
 * `decodeU64x32(number): bigint`, `quantizeU64x32(bigint): bigint`
 * (round-trip helper). No env vars, no I/O.
 *
 * Place in the package: a leaf module with NO client/RPC/ABI dependency,
 * consumed by `slot.ts` (one lane field) and directly by scripts/tests that
 * need to predict the quantized price.
 */
export const MANT_BITS = 27;
export const MANT_MAX = (1n << 27n) - 1n;
export const EXP_MAX = 31;
export const U64X32_MAX = MANT_MAX << 31n;

export function encodeU64x32(value: bigint): number {
  if (value < 0n) throw new RangeError(`u64x32: negative value ${value}`);
  if (value > U64X32_MAX) throw new RangeError(`u64x32: ${value} exceeds max ${U64X32_MAX}`);
  let exponent = 0;
  let mantissa = value;
  while (mantissa > MANT_MAX) {
    mantissa >>= 1n;
    exponent += 1;
  }
  // Multiplication keeps the full uint32: JS bitwise operators work on 32-bit signed integers.
  return exponent * 2 ** MANT_BITS + Number(mantissa);
}

export function decodeU64x32(packed: number): bigint {
  if (!Number.isInteger(packed) || packed < 0 || packed > 0xffffffff) {
    throw new RangeError(`u64x32: packed value ${packed} is not a u32`);
  }
  const exponent = Math.floor(packed / 2 ** MANT_BITS);
  const mantissa = packed % 2 ** MANT_BITS;
  return BigInt(mantissa) << BigInt(exponent);
}

/** The decoded value a readback returns for `value` (shows the quantization error). */
export function quantizeU64x32(value: bigint): bigint {
  return decodeU64x32(encodeU64x32(value));
}
