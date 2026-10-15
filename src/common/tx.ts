// SPDX-License-Identifier: MIT
/**
 * Transaction submission shared by every write path: simulate by default, send on request.
 *
 * Purpose: the oracle wrappers broadcast only when the caller passes `send`, and the scripts
 * under `scripts/` pass it only when their command line carries `--send`. Without it, each
 * transaction is simulated from the signing wallet with `eth_estimateGas` — a revert
 * surfaces as it would on-chain — and nothing is sent.
 *
 * What happens inside: `sendRequested` looks for `--send` in `process.argv`; `submit` either
 * estimates the transaction and returns `null`, or sends it, awaits the receipt, asserts
 * `status === 1` and returns the receipt; `dryRunNotice` prints the line a script ends with
 * after a simulation.
 *
 * Inputs/outputs/env: no env vars. `submit(clients, tx, send)` needs `clients.wallet`
 * (`requireWallet` throws a clear error otherwise).
 *
 * Place in the package: the write paths of `src/compressed/oracle.ts`, `src/pyth/oracle.ts`
 * and `src/chainlink/oracle.ts` call `submit`; every script that writes passes
 * `sendRequested()` down to them.
 */
import type { TransactionReceipt, TransactionRequest, Wallet } from 'ethers';
import type { Clients } from './clients.js';

export const SEND_FLAG = '--send';

export function sendRequested(argv: readonly string[] = process.argv): boolean {
  return argv.includes(SEND_FLAG);
}

export function requireWallet(clients: Clients): Wallet {
  if (!clients.wallet) throw new Error('a private key is required for this operation');
  return clients.wallet;
}

/** Simulates `tx` (returns null) or, with `send`, sends it and returns the successful receipt. */
export async function submit(
  clients: Clients,
  tx: TransactionRequest,
  send: boolean,
): Promise<TransactionReceipt | null> {
  const wallet = requireWallet(clients);
  if (!send) {
    await wallet.estimateGas(tx);
    return null;
  }
  const sent = await wallet.sendTransaction(tx);
  const receipt = await sent.wait();
  if (!receipt || receipt.status !== 1) throw new Error(`transaction ${sent.hash} reverted`);
  return receipt;
}

export function dryRunNotice(what: string): void {
  console.log(`dry run: ${what} simulated, nothing sent — add ${SEND_FLAG} to send it`);
}
