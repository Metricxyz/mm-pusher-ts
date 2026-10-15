// SPDX-License-Identifier: MIT
/**
 * ethers v6 wrapper around CompressedOracleV1.
 *
 * Push path: the contract has no push function — `pushSlots` sends raw calldata
 * (one zero byte, then the slot words) to the contract's fallback(). The calldata,
 * the slot word and the `updateBySignature` digest are specified in
 * `docs/oracle-packet-structure.md`; namespaces and feedIds in `docs/slot-structure.md`.
 * A word that is not strictly newer than the stored slot is ignored without a revert,
 * so a successful transaction can leave a feed unchanged — verify with readOracleData.
 *
 * `pusherConsentDigest` is the 32-byte digest a pusher signs for `allowPushers`:
 * keccak256(abi.encode(chainid, oracle, deadline, pusher, creator)), signed as an
 * EIP-191 personal message (`signDigest`).
 *
 * Purpose: give scripts a typed, ethers-native surface (reads via a
 * `Provider`, writes via a `Wallet`) over `CompressedOracleV1`, plus the
 * off-chain digest/signing helpers the delegation and signed-update flows
 * need. `COMPRESSED_ORACLE_ABI` also carries `removePushers` and
 * `revokePusher`, the revocation calls script 02's header describes.
 *
 * What happens inside: `COMPRESSED_ORACLE_ABI` is a plain array of
 * human-readable Solidity signatures — ethers' `Contract`/`Interface` parse
 * these directly. Every write path builds its transaction (raw calldata for
 * the push, `populateTransaction` for the named functions) and hands it to
 * `submit` (`../common/tx.ts`): without `send` the transaction is only
 * simulated and the function returns `null`; with `send` it returns the
 * successful receipt. Every read path builds `new Contract(oracle, ABI,
 * provider)` — no wallet/signer involved. Struct-typed returns
 * (`getOracleData`) come back as an ethers `Result` with BOTH indexed and
 * named field access; this file destructures by name.
 *
 * NOTE on number vs. bigint: ethers v6 decodes every ABI int/uint width
 * (uint16 included) as `bigint`. `readOracleData` `Number()`-narrows the two
 * uint16 spread fields, because the package handles spreads as `number`;
 * `price` (uint64), `timestampMs` (uint56) and the guard's `min`/`max`
 * (uint128) stay `bigint` for full precision.
 *
 * Inputs/outputs/env: every write takes a `Clients` (see
 * `../common/clients.ts`), the oracle address, function-specific arguments
 * and `send`; writes need `clients.wallet`. Reads take a `Provider`. No env
 * vars are read here.
 *
 * Place in the package: this is the compressed-lane equivalent of
 * `../pyth/oracle.ts`; every `scripts/0x-*.ts` file and
 * `demo/assert-stale-ignored.ts` calls into this module.
 */
import {
  AbiCoder,
  Contract,
  concat,
  getBytes,
  keccak256,
  type Provider,
  type Wallet,
} from 'ethers';
import type { Clients } from '../common/clients.js';
import { requireWallet, submit } from '../common/tx.js';
import type { Address, Hex } from '../common/types.js';

export const COMPRESSED_ORACLE_ABI = [
  'function feedIdOf(address creator, uint8 slotIndex, uint8 positionIndex) view returns (bytes32)',
  'function getOracleData(bytes32 feedId) view returns ((uint64 price, uint16 spread0, uint16 spread1, uint56 timestampMs))',
  'function priceGuard(bytes32 feedId) view returns (uint128 min, uint128 max)',
  'function namespaceRemapping(address pusher) view returns (address creator)',
  'function allowPushers(uint256 deadline, address[] pushers, bytes[] signatures)',
  'function removePushers(address[] pushers)',
  'function revokePusher()',
  'function setPriceGuard(bytes32 feedId, uint128 minPrice, uint128 maxPrice)',
  'function updateBySignature(address feedCreator, uint256 newSlotValue, bytes signature) returns (bool)',
] as const;

const abiCoder = AbiCoder.defaultAbiCoder();

/* ── digests & signing ── */

export function pusherConsentDigest(
  chainId: bigint,
  oracle: Address,
  deadline: bigint,
  pusher: Address,
  creator: Address,
): Hex {
  return keccak256(
    abiCoder.encode(
      ['uint256', 'address', 'uint256', 'address', 'address'],
      [chainId, oracle, deadline, pusher, creator],
    ),
  ) as Hex;
}

export function slotUpdateDigest(
  chainId: bigint,
  oracle: Address,
  creator: Address,
  word: bigint,
): Hex {
  return keccak256(
    abiCoder.encode(['uint256', 'address', 'address', 'uint256'], [chainId, oracle, creator, word]),
  ) as Hex;
}

/** EIP-191 personal-sign of a 32-byte digest — matches toEthSignedMessageHash + ECDSA.recover. */
export function signDigest(wallet: Wallet, digest: Hex): Promise<Hex> {
  return wallet.signMessage(getBytes(digest)) as Promise<Hex>;
}

/* ── timestamps ── */

/**
 * The timestamp (unix ms) for a word pushed now: the wall clock, capped at the last millisecond
 * of the latest block's second. The oracle rejects a word whose second lies past block time plus
 * its drift (`FutureTimestamp`, docs/oracle-packet-structure.md "Required guards"); the block
 * that includes the push is no older than the latest block, so the capped value passes at any
 * drift.
 */
export async function pushTimestampMs(provider: Provider): Promise<bigint> {
  const latest = await provider.getBlock('latest');
  if (!latest) throw new Error('pushTimestampMs: no latest block');
  const cap = BigInt(latest.timestamp) * 1000n + 999n;
  const now = BigInt(Date.now());
  return now < cap ? now : cap;
}

/* ── writes: simulated unless `send` (see ../common/tx.ts) ── */

export function pushSlots(clients: Clients, oracle: Address, words: Hex[], send: boolean) {
  if (words.length === 0) throw new Error('pushSlots: no words');
  // Calldata = 0x00 + N×32 bytes (docs/oracle-packet-structure.md, "Fallback payload").
  return submit(clients, { to: oracle, data: concat(['0x00', ...words]) }, send);
}

export async function allowPushers(
  clients: Clients,
  oracle: Address,
  deadline: bigint,
  pushers: Address[],
  signatures: Hex[],
  send: boolean,
) {
  const contract = new Contract(oracle, COMPRESSED_ORACLE_ABI, requireWallet(clients));
  const tx = await contract.allowPushers.populateTransaction(deadline, pushers, signatures);
  return submit(clients, tx, send);
}

/** staticCall first: a stale word returns { accepted: false } and nothing is simulated or sent. */
export async function updateBySignature(
  clients: Clients,
  oracle: Address,
  creator: Address,
  word: bigint,
  signature: Hex,
  send: boolean,
) {
  const contract = new Contract(oracle, COMPRESSED_ORACLE_ABI, requireWallet(clients));
  const result = (await contract.updateBySignature.staticCall(creator, word, signature)) as boolean;
  if (!result) return { accepted: false, receipt: null };
  const tx = await contract.updateBySignature.populateTransaction(creator, word, signature);
  return { accepted: true, receipt: await submit(clients, tx, send) };
}

export async function setPriceGuard(
  clients: Clients,
  oracle: Address,
  feedId: Hex,
  min: bigint,
  max: bigint,
  send: boolean,
) {
  const contract = new Contract(oracle, COMPRESSED_ORACLE_ABI, requireWallet(clients));
  const tx = await contract.setPriceGuard.populateTransaction(feedId, min, max);
  return submit(clients, tx, send);
}

/* ── reads (all open, permissionless views on the compressed oracle) ── */

export async function readOracleData(provider: Provider, oracle: Address, feedId: Hex) {
  const contract = new Contract(oracle, COMPRESSED_ORACLE_ABI, provider);
  const d = await contract.getOracleData(feedId);
  return {
    price: d.price as bigint,
    // uint16 on the wire: ethers decodes it as bigint; spreads are numbers in this package.
    spread0: Number(d.spread0),
    spread1: Number(d.spread1),
    timestampMs: BigInt(d.timestampMs),
  };
}

export async function readPriceGuard(provider: Provider, oracle: Address, feedId: Hex) {
  const contract = new Contract(oracle, COMPRESSED_ORACLE_ABI, provider);
  const g = await contract.priceGuard(feedId);
  return { min: g.min as bigint, max: g.max as bigint };
}

export async function readFeedIdOf(
  provider: Provider,
  oracle: Address,
  creator: Address,
  slotIndex: number,
  positionIndex: number,
): Promise<Hex> {
  const contract = new Contract(oracle, COMPRESSED_ORACLE_ABI, provider);
  return (await contract.feedIdOf(creator, slotIndex, positionIndex)) as Hex;
}

export async function readNamespaceRemapping(
  provider: Provider,
  oracle: Address,
  pusher: Address,
): Promise<Address> {
  const contract = new Contract(oracle, COMPRESSED_ORACLE_ABI, provider);
  return (await contract.namespaceRemapping(pusher)) as Address;
}
