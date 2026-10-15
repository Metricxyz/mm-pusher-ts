// SPDX-License-Identifier: MIT
/**
 * ethers v6 client plumbing — the ONE place the scripts and the demo build
 * their provider + (optional) wallet from an RPC URL and an optional private key.
 *
 * Purpose: build the two ethers v6 primitives (`JsonRpcProvider`, `Wallet`)
 * every read/write path in this package needs, from one `{ rpcUrl,
 * privateKey? }` options bag. `Wallet` signs against whatever `chainId` the
 * provider reports, so `Clients` carries only that `chainId` as a number.
 *
 * What happens inside `makeClients`: opens a `JsonRpcProvider` against
 * `opts.rpcUrl` with its low-level read-result cache DISABLED
 * (`cacheTimeout: -1`, see below), awaits `provider.getNetwork()` once
 * (this both confirms the RPC is reachable and forces ethers' lazy network
 * detection to resolve before any caller touches the provider), narrows
 * `chainId` to a plain `number` via `Number()`, and — only if
 * `opts.privateKey` was supplied — constructs a `Wallet` connected to that
 * same provider so every write path (`sendTransaction`,
 * `contract.method(...)`) is chain-aware from the start.
 *
 * `cacheTimeout: -1` turns off ethers' 250ms cache of identical provider
 * calls, so every nonce lookup (`getTransactionCount(address, "pending")` in
 * `Wallet.sendTransaction`) reads the chain: two sends from one wallet within
 * 250ms — `demo/assert-stale-ignored.ts` on anvil — each get a fresh nonce.
 *
 * Inputs/outputs/env: takes `{ rpcUrl, privateKey? }`; no env vars are read
 * directly here (callers pass `RPC_URL`/`*_PRIVATE_KEY` in from `env.ts`).
 * Returns a `Clients` object: `provider` (always present), `wallet` (`null`
 * when no private key was given — read-only scripts run this way), and the
 * narrowed `chainId`.
 *
 * Place in the package: every script under `scripts/` and the demo entry
 * points that talk to a chain build their `Clients` here; the write paths of
 * the three oracle wrappers (`src/compressed/oracle.ts`, `src/pyth/oracle.ts`,
 * `src/chainlink/oracle.ts`) take a `Clients`.
 */
import { JsonRpcProvider, Wallet } from 'ethers';
import type { Hex } from './types.js';

export interface Clients {
  provider: JsonRpcProvider;
  wallet: Wallet | null; // connected to provider
  chainId: number;
}

export async function makeClients(opts: { rpcUrl: string; privateKey?: Hex }): Promise<Clients> {
  // cacheTimeout: -1 — every call reads the chain (see the header).
  const provider = new JsonRpcProvider(opts.rpcUrl, undefined, { cacheTimeout: -1 });
  const network = await provider.getNetwork();
  const chainId = Number(network.chainId);
  const wallet = opts.privateKey ? new Wallet(opts.privateKey, provider) : null;
  return { provider, wallet, chainId };
}
