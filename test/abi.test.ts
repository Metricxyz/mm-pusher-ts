// SPDX-License-Identifier: MIT
/**
 * Pins the human-readable ABIs the wrappers call against the vendored artifacts' ABIs: every
 * function in `COMPRESSED_ORACLE_ABI` and `PYTH_PRICE_ABI` must exist in
 * `demo/artifacts/CompressedOracleV1.json` / `demo/artifacts/PythOracle.json` with the same
 * selector, the same output types and the same state mutability.
 */
import { Interface, type InterfaceAbi } from 'ethers';
import { describe, expect, it } from 'vitest';
import compressed from '../demo/artifacts/CompressedOracleV1.json';
import pyth from '../demo/artifacts/PythOracle.json';
import { COMPRESSED_ORACLE_ABI } from '../src/compressed/oracle.js';
import { PYTH_PRICE_ABI } from '../src/pyth/oracle.js';

const CASES: [string, readonly string[], InterfaceAbi][] = [
  ['CompressedOracleV1', COMPRESSED_ORACLE_ABI, compressed.abi as InterfaceAbi],
  ['PythOracle', PYTH_PRICE_ABI, pyth.abi as InterfaceAbi],
];

describe('wrapper ABIs match the vendored artifacts', () => {
  for (const [name, ours, artifactAbi] of CASES) {
    const theirs = new Interface(artifactAbi);
    new Interface(ours).forEachFunction((fn) => {
      it(`${name}.${fn.format('sighash')}`, () => {
        const deployed = theirs.getFunction(fn.selector);
        expect(deployed, 'function missing from the artifact ABI').not.toBeNull();
        expect(deployed!.outputs.map((o) => o.format('sighash'))).toEqual(
          fn.outputs.map((o) => o.format('sighash')),
        );
        expect(deployed!.stateMutability).toBe(fn.stateMutability);
      });
    });
  }
});
