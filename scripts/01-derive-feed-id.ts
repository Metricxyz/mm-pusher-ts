// SPDX-License-Identifier: MIT
/**
 * Prints the registrationless feedIds for a creator's slot — one per position (0..3).
 * There is NO registration step: a feed exists once its first update lands. The feedId
 * layout is in docs/slot-structure.md.
 *
 * What happens: takes the creator from `CREATOR_ADDRESS`, or derives it from
 * `CREATOR_PRIVATE_KEY`; without `RPC_URL`, prints the 4 locally-derived feedIds for
 * `CHAIN_ID`; with `RPC_URL`, also calls the deployed oracle's own `feedIdOf` for each
 * position and exits non-zero on any mismatch. Read-only: no transaction leaves this script.
 *
 * Flags: none
 * Env:
 *   CREATOR_ADDRESS            creator whose feedIds are printed (default: the address of
 *                              CREATOR_PRIVATE_KEY)
 *   CREATOR_PRIVATE_KEY        used only to derive the creator address when CREATOR_ADDRESS is unset
 *   SLOT_INDEX                 slot (0-255) inside the creator's namespace (default 0)
 *   RPC_URL                    optional; when set, every id is cross-checked on-chain
 *   COMPRESSED_ORACLE_ADDRESS  CompressedOracleV1 address; required with RPC_URL
 *   CHAIN_ID                   chain id for the offline derivation; required without RPC_URL
 * Run: npx tsx --env-file=.env scripts/01-derive-feed-id.ts
 *
 * Place in the package: compressed lane, step 0 — run before pushing anything, so
 * downstream consumers can be configured with the right ids ahead of time.
 */
import { Wallet } from 'ethers';
import type { Address, Hex } from '../src/common/types.js';
import { feedIdOf } from '../src/compressed/feed-id.js';
import { readFeedIdOf } from '../src/compressed/oracle.js';
import { envInt, envOr, requireEnv } from '../src/common/env.js';
import { makeClients } from '../src/common/clients.js';

const creator: Address = process.env.CREATOR_ADDRESS
  ? (process.env.CREATOR_ADDRESS as Address)
  : new Wallet(requireEnv('CREATOR_PRIVATE_KEY') as Hex).address;
const slotIndex = envInt('SLOT_INDEX', 0);
const rpcUrl = envOr('RPC_URL', '');

if (!rpcUrl) {
  console.log(
    `creator ${creator}, slot ${slotIndex} (offline — set RPC_URL to cross-check on-chain):`,
  );
  // chainId must be known to derive an id; offline mode requires CHAIN_ID
  const chainId = envInt('CHAIN_ID', 0);
  if (!chainId) throw new Error('offline mode needs CHAIN_ID');
  for (let pos = 0; pos < 4; pos++)
    console.log(`  position ${pos}: ${feedIdOf(creator, chainId, slotIndex, pos)}`);
} else {
  const clients = await makeClients({ rpcUrl });
  const oracle = requireEnv('COMPRESSED_ORACLE_ADDRESS') as Address;
  console.log(`creator ${creator}, slot ${slotIndex}, chain ${clients.chainId}:`);
  for (let pos = 0; pos < 4; pos++) {
    const local = feedIdOf(creator, clients.chainId, slotIndex, pos);
    const onchain = await readFeedIdOf(clients.provider, oracle, creator, slotIndex, pos);
    if (local.toLowerCase() !== onchain.toLowerCase()) {
      console.error(`MISMATCH at position ${pos}: local ${local} != on-chain ${onchain}`);
      process.exit(1);
    }
    console.log(`  position ${pos}: ${local} (verified on-chain)`);
  }
}
