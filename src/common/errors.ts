// SPDX-License-Identifier: MIT
/** Maps known custom-error selectors of the oracles to actionable diagnostics. */
import { keccak256, stringToBytes } from 'viem';

const KNOWN: Record<string, string> = {};
for (const [sig, hint] of [
  [
    'FutureTimestamp()',
    'timestamp ahead of chain time beyond the allowed drift — check NTP, retry',
  ],
  ['BadCalldataLength()', 'push calldata must be a non-zero multiple of 32 bytes'],
  ['FeedNotFound(bytes32)', 'feed has no data yet (or wrong chain / feedId)'],
  ['FeedIdMismatch(uint256,uint32,uint32)', 'calldata feed-id order != payload feed order'],
  ['FeedsLengthMismatch(uint256,uint256)', 'feed-id count != payload feed count'],
  ['UnexpectedPropsCount(uint256,uint256)', 'payload property set != the set the oracle expects'],
  ['UnknownProperty(uint8)', 'payload carries a property this oracle deployment does not accept'],
  ['InvalidMagic()', 'payload is not a Lazer-signed update'],
  ['NoSelfRemapping()', 'a key cannot delegate to itself'],
  ['InvalidGuard(address)', 'sender is not the guard authority for this feed'],
] as const) {
  KNOWN[keccak256(stringToBytes(sig)).slice(0, 10)] = `${sig} — ${hint}`;
}

export function describeRevert(err: unknown): string {
  for (let e = err as { data?: unknown; cause?: unknown } | null; e; e = e.cause as typeof e) {
    const candidates = [e.data, (e.data as { data?: unknown } | undefined)?.data];
    for (const c of candidates) {
      if (typeof c === 'string' && c.startsWith('0x') && c.length >= 10) {
        const known = KNOWN[c.slice(0, 10)];
        if (known) return known;
      }
    }
  }
  return err instanceof Error ? err.message : String(err);
}
