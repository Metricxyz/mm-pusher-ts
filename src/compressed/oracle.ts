// SPDX-License-Identifier: MIT
/**
 * viem wrapper around CompressedOracleV1.
 *
 * Push path: the contract has NO push function selector — raw calldata (N x 32-byte
 * slot words, length a non-zero multiple of 32) is sent to the contract address and
 * lands in its fallback(). The sender pushes into namespaceRemapping[sender], falling
 * back to its own namespace (zero-setup default). Stale words (timestamp not strictly
 * newer) are SILENTLY ignored — verify with readOracleData when it matters.
 *
 * Signature paths mirror the contract exactly:
 *  - allowPushers consent: EIP-191 personal-sign over
 *      keccak256(abi.encode(chainid, oracle, deadline, pusher, creator))     (signed by the PUSHER)
 *  - updateBySignature:    EIP-191 personal-sign over
 *      keccak256(abi.encode(chainid, oracle, creator, slotWord))             (signed by the CREATOR)
 */
import {
  concatHex,
  encodeAbiParameters,
  keccak256,
  parseAbi,
  parseAbiParameters,
  type Address,
  type Hex,
  type PublicClient,
  type TransactionReceipt,
} from 'viem';
import type { PrivateKeyAccount } from 'viem/accounts';
import type { Clients } from '../common/clients.js';

export const COMPRESSED_ORACLE_ABI = parseAbi([
  'function feedIdOf(address creator, uint8 slotIndex, uint8 positionIndex) view returns (bytes32)',
  'function getOracleData(bytes32 feedId) view returns ((uint64 price, uint16 spread0, uint16 spread1, uint56 timestampMs))',
  'function priceGuard(bytes32 feedId) view returns (uint128 min, uint128 max)',
  'function namespaceRemapping(address pusher) view returns (address creator)',
  'function allowPushers(uint256 deadline, address[] pushers, bytes[] signatures)',
  'function removePushers(address[] pushers)',
  'function revokePusher()',
  'function setPriceGuard(bytes32 feedId, uint128 minPrice, uint128 maxPrice)',
  'function updateBySignature(address feedCreator, uint256 newSlotValue, bytes signature) returns (bool)',
]);

function requireWallet(clients: Clients) {
  if (!clients.walletClient || !clients.account)
    throw new Error('a private key is required for this operation');
  return { walletClient: clients.walletClient, account: clients.account };
}

async function sendAndWait(clients: Clients, tx: Promise<Hex>): Promise<TransactionReceipt> {
  const hash = await tx;
  const receipt = await clients.publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success') throw new Error(`transaction ${hash} reverted`);
  return receipt;
}

/* ── digests & signing ── */

export function pusherConsentDigest(
  chainId: bigint,
  oracle: Address,
  deadline: bigint,
  pusher: Address,
  creator: Address,
): Hex {
  return keccak256(
    encodeAbiParameters(parseAbiParameters('uint256, address, uint256, address, address'), [
      chainId,
      oracle,
      deadline,
      pusher,
      creator,
    ]),
  );
}

export function slotUpdateDigest(
  chainId: bigint,
  oracle: Address,
  creator: Address,
  word: bigint,
): Hex {
  return keccak256(
    encodeAbiParameters(parseAbiParameters('uint256, address, address, uint256'), [
      chainId,
      oracle,
      creator,
      word,
    ]),
  );
}

/** EIP-191 personal-sign of a 32-byte digest — matches toEthSignedMessageHash + ECDSA.recover. */
export function signDigest(account: PrivateKeyAccount, digest: Hex): Promise<Hex> {
  return account.signMessage({ message: { raw: digest } });
}

/* ── writes ── */

export function pushSlots(
  clients: Clients,
  oracle: Address,
  words: Hex[],
): Promise<TransactionReceipt> {
  if (words.length === 0) throw new Error('pushSlots: no words');
  const { walletClient, account } = requireWallet(clients);
  return sendAndWait(
    clients,
    walletClient.sendTransaction({
      account,
      chain: clients.chain,
      to: oracle,
      data: concatHex(words),
    }),
  );
}

export function allowPushers(
  clients: Clients,
  oracle: Address,
  deadline: bigint,
  pushers: Address[],
  signatures: Hex[],
): Promise<TransactionReceipt> {
  const { walletClient, account } = requireWallet(clients);
  return sendAndWait(
    clients,
    walletClient.writeContract({
      account,
      chain: clients.chain,
      address: oracle,
      abi: COMPRESSED_ORACLE_ABI,
      functionName: 'allowPushers',
      args: [deadline, pushers, signatures],
    }),
  );
}

/** Simulates first: a stale word returns { accepted: false } without spending gas. */
export async function updateBySignature(
  clients: Clients,
  oracle: Address,
  creator: Address,
  word: bigint,
  signature: Hex,
): Promise<{ accepted: boolean; receipt: TransactionReceipt | null }> {
  const { walletClient, account } = requireWallet(clients);
  const { result } = await clients.publicClient.simulateContract({
    account,
    address: oracle,
    abi: COMPRESSED_ORACLE_ABI,
    functionName: 'updateBySignature',
    args: [creator, word, signature],
  });
  if (!result) return { accepted: false, receipt: null };
  const receipt = await sendAndWait(
    clients,
    walletClient.writeContract({
      account,
      chain: clients.chain,
      address: oracle,
      abi: COMPRESSED_ORACLE_ABI,
      functionName: 'updateBySignature',
      args: [creator, word, signature],
    }),
  );
  return { accepted: true, receipt };
}

export function setPriceGuard(
  clients: Clients,
  oracle: Address,
  feedId: Hex,
  min: bigint,
  max: bigint,
): Promise<TransactionReceipt> {
  const { walletClient, account } = requireWallet(clients);
  return sendAndWait(
    clients,
    walletClient.writeContract({
      account,
      chain: clients.chain,
      address: oracle,
      abi: COMPRESSED_ORACLE_ABI,
      functionName: 'setPriceGuard',
      args: [feedId, min, max],
    }),
  );
}

/* ── reads (all open, permissionless views on the compressed oracle) ── */

export async function readOracleData(publicClient: PublicClient, oracle: Address, feedId: Hex) {
  const d = await publicClient.readContract({
    address: oracle,
    abi: COMPRESSED_ORACLE_ABI,
    functionName: 'getOracleData',
    args: [feedId],
  });
  return {
    price: d.price,
    spread0: d.spread0,
    spread1: d.spread1,
    timestampMs: BigInt(d.timestampMs),
  };
}

export async function readPriceGuard(publicClient: PublicClient, oracle: Address, feedId: Hex) {
  const [min, max] = await publicClient.readContract({
    address: oracle,
    abi: COMPRESSED_ORACLE_ABI,
    functionName: 'priceGuard',
    args: [feedId],
  });
  return { min, max };
}

export function readFeedIdOf(
  publicClient: PublicClient,
  oracle: Address,
  creator: Address,
  slotIndex: number,
  positionIndex: number,
): Promise<Hex> {
  return publicClient.readContract({
    address: oracle,
    abi: COMPRESSED_ORACLE_ABI,
    functionName: 'feedIdOf',
    args: [creator, slotIndex, positionIndex],
  });
}

export function readNamespaceRemapping(
  publicClient: PublicClient,
  oracle: Address,
  pusher: Address,
): Promise<Address> {
  return publicClient.readContract({
    address: oracle,
    abi: COMPRESSED_ORACLE_ABI,
    functionName: 'namespaceRemapping',
    args: [pusher],
  });
}
