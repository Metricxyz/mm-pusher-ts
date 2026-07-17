// SPDX-License-Identifier: MIT
/**
 * viem wrapper around PythOracle.
 *
 * Push: raw calldata [feedsLength:2][feedIds:4 each][lazer signed update] to the
 * contract's fallback(); the feed-id list MUST match the payload's feed order
 * (FeedIdMismatch otherwise). value = 0 — the 1-wei Lazer verification fee is paid
 * from the ORACLE's own balance (top up with a plain transfer; receive() is payable).
 *
 * Readback: PythOracle's public getters revert ReadDisabled(). The supported
 * off-chain read is an eth_call of price(feedId, address(0)) with NO from account:
 * under eth_call defaults tx.origin == address(0), which skips the pool gating.
 * price() is NON-view (it emits PriceRead), so this must stay a raw call — viem's
 * readContract would reject it. refTime comes back in SECONDS.
 */
import {
  concatHex,
  decodeFunctionResult,
  encodeFunctionData,
  keccak256,
  numberToHex,
  parseAbi,
  stringToBytes,
  zeroAddress,
  type Address,
  type Hex,
  type PublicClient,
  type TransactionReceipt,
} from 'viem';
import type { Clients } from '../common/clients.js';

export const PYTH_PRICE_ABI = parseAbi([
  'function price(bytes32 feedId, address pool) returns (uint256 mid, uint256 spread, uint16 spread1, uint256 refTime)',
]);

const FEED_NOT_FOUND_SELECTOR = keccak256(stringToBytes('FeedNotFound(bytes32)')).slice(0, 10);

export function pythFeedIdToBytes32(feedId: number): Hex {
  if (!Number.isInteger(feedId) || feedId < 0 || feedId > 0xffffffff) {
    throw new RangeError(`pyth: feed id ${feedId} is not a uint32`);
  }
  return numberToHex(feedId, { size: 32 });
}

export function buildPushCalldata(feedIds: number[], signedUpdate: Hex): Hex {
  if (feedIds.length === 0 || feedIds.length > 0xffff)
    throw new RangeError('pyth: 1..65535 feed ids');
  return concatHex([
    numberToHex(feedIds.length, { size: 2 }),
    ...feedIds.map((id) => numberToHex(id, { size: 4 })),
    signedUpdate,
  ]);
}

/** The shared relay core used by both 10-pyth-push-once and 11-pyth-run-pusher. */
export async function relayUpdate(
  clients: Clients,
  oracle: Address,
  feedIds: number[],
  signedUpdate: Hex,
): Promise<TransactionReceipt> {
  if (!clients.walletClient || !clients.account)
    throw new Error('a private key is required to relay');
  const hash = await clients.walletClient.sendTransaction({
    account: clients.account,
    chain: clients.chain,
    to: oracle,
    data: buildPushCalldata(feedIds, signedUpdate),
  });
  const receipt = await clients.publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success') throw new Error(`relay transaction ${hash} reverted`);
  return receipt;
}

export async function readPythPrice(
  publicClient: PublicClient,
  oracle: Address,
  feedId: number,
): Promise<{ mid: bigint; spread0: bigint; spread1: number; refTimeSec: bigint } | null> {
  const data = encodeFunctionData({
    abi: PYTH_PRICE_ABI,
    functionName: 'price',
    args: [pythFeedIdToBytes32(feedId), zeroAddress],
  });
  try {
    const { data: out } = await publicClient.call({ to: oracle, data }); // NOTE: no `account`
    if (!out) throw new Error('pyth: empty result from price()');
    const [mid, spread, spread1, refTime] = decodeFunctionResult({
      abi: PYTH_PRICE_ABI,
      functionName: 'price',
      data: out,
    });
    return { mid, spread0: spread, spread1, refTimeSec: refTime };
  } catch (err) {
    if (findRevertData(err)?.startsWith(FEED_NOT_FOUND_SELECTOR)) return null; // feed has no data yet
    throw err;
  }
}

function findRevertData(err: unknown): string | null {
  for (let e = err as { data?: unknown; cause?: unknown } | null; e; e = e.cause as typeof e) {
    if (typeof e.data === 'string' && e.data.startsWith('0x')) return e.data;
    const nested = (e.data as { data?: unknown } | undefined)?.data;
    if (typeof nested === 'string' && nested.startsWith('0x')) return nested;
  }
  return null;
}

export function getOracleBalance(publicClient: PublicClient, oracle: Address): Promise<bigint> {
  return publicClient.getBalance({ address: oracle });
}
