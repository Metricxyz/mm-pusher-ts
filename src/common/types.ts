// SPDX-License-Identifier: MIT
/**
 * Local branded-ish type aliases for hex strings and addresses.
 *
 * Purpose: ethers v6 does not export its own branded string types — every
 * address/hex value is a plain `string` at the type level. This file is the
 * SINGLE place that defines what the rest of the package imports for these
 * two concepts.
 *
 * What happens inside: nothing at runtime — this file is types only and
 * compiles away completely.
 *
 * Inputs/outputs/env: none (pure type declarations, no runtime values).
 *
 * Place in the package: imported by the modules under `src/`, `scripts/`,
 * `demo/`, and `test/` that need a hex-string or address type. `Hex` keeps
 * the `0x${string}` template-literal shape so callers still get compile-time
 * "starts with 0x" checking; `Address` is a plain `string`, and ethers accepts
 * checksummed and lowercase addresses alike.
 */
export type Hex = `0x${string}`;
export type Address = string;
