// SPDX-License-Identifier: MIT
/**
 * Pyth Lazer wire-format codec for the subset PythOracle consumes (LazerConsumer.sol):
 * strict 4-property schema Price(0) / Exponent(4) / Confidence(5) / FeedUpdateTimestamp(12).
 * build+sign exist for the OFFLINE DEMO ONLY — in production the signed envelope comes
 * from the Pyth Lazer service verbatim and is never constructed locally.
 */
import {
  concatHex,
  keccak256,
  numberToHex,
  sliceHex,
  stringToBytes,
  toBytes,
  type Hex,
} from 'viem';
import { sign } from 'viem/accounts';

export const LAZER_MAGIC = 0x93c7d375;
export const EVM_ENVELOPE_MAGIC = 706910618; // 0x2a22999a
/** Same derivation as test/utils/LazerTestPayload.sol: keccak256("lazer-test-signer"). */
export const DEMO_SIGNER_PRIVATE_KEY: Hex = keccak256(stringToBytes('lazer-test-signer'));

export interface LazerFeed {
  feedId: number;
  price: bigint; // int64, two's complement on the wire
  exponent: number; // int16
  confidence: bigint; // uint64
  timestampUs: bigint; // uint64 microseconds
}

const int64 = (v: bigint): Hex => numberToHex(BigInt.asUintN(64, v), { size: 8 });
const int16 = (v: number): Hex => numberToHex(Number(BigInt.asUintN(16, BigInt(v))), { size: 2 });

export function buildFeed(f: LazerFeed): Hex {
  return concatHex([
    numberToHex(f.feedId, { size: 4 }),
    numberToHex(4, { size: 1 }), // numProps
    numberToHex(0, { size: 1 }),
    int64(f.price),
    numberToHex(4, { size: 1 }),
    int16(f.exponent),
    numberToHex(5, { size: 1 }),
    numberToHex(f.confidence, { size: 8 }),
    numberToHex(12, { size: 1 }),
    numberToHex(1, { size: 1 }), // exists flag
    numberToHex(f.timestampUs, { size: 8 }),
  ]);
}

export function buildPayload(headerTimestampUs: bigint, channel: number, feeds: LazerFeed[]): Hex {
  if (feeds.length === 0 || feeds.length > 255) throw new RangeError('lazer: 1..255 feeds');
  return concatHex([
    numberToHex(LAZER_MAGIC, { size: 4 }),
    numberToHex(headerTimestampUs, { size: 8 }),
    numberToHex(channel, { size: 1 }),
    numberToHex(feeds.length, { size: 1 }),
    ...feeds.map(buildFeed),
  ]);
}

/** DEMO ONLY: signs keccak256(payload) RAW (no EIP-191 prefix), like PythLazer.verifyUpdate expects. */
export async function signEnvelope(payload: Hex, privateKey: Hex): Promise<Hex> {
  const sig = await sign({ hash: keccak256(payload), privateKey });
  if (sig.yParity === undefined) throw new Error('lazer: sign() did not return yParity');
  const payloadLen = (payload.length - 2) / 2;
  return concatHex([
    numberToHex(EVM_ENVELOPE_MAGIC, { size: 4 }),
    sig.r,
    sig.s,
    numberToHex(sig.yParity, { size: 1 }), // envelope stores v - 27 == yParity
    numberToHex(payloadLen, { size: 2 }),
    payload,
  ]);
}

export function parseEnvelope(update: Hex): { payload: Hex; r: Hex; s: Hex; yParity: number } {
  const bytes = toBytes(update);
  if (bytes.length < 71) throw new RangeError('lazer: envelope too short');
  const magic = Number(BigInt(sliceHex(update, 0, 4)));
  if (magic !== EVM_ENVELOPE_MAGIC) throw new RangeError('lazer: bad envelope magic');
  const payloadLen = Number(BigInt(sliceHex(update, 69, 71)));
  if (bytes.length < 71 + payloadLen) throw new RangeError('lazer: envelope truncated');
  return {
    r: sliceHex(update, 4, 36),
    s: sliceHex(update, 36, 68),
    yParity: bytes[68],
    payload: sliceHex(update, 71, 71 + payloadLen),
  };
}

export function parsePayload(payload: Hex): {
  timestampUs: bigint;
  channel: number;
  feeds: LazerFeed[];
} {
  const bytes = toBytes(payload);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0) !== LAZER_MAGIC) throw new RangeError('lazer: bad payload magic');
  const timestampUs = view.getBigUint64(4);
  const channel = view.getUint8(12);
  const feedsLen = view.getUint8(13);
  let pos = 14;
  const feeds: LazerFeed[] = [];
  for (let i = 0; i < feedsLen; i++) {
    const feedId = view.getUint32(pos);
    const numProps = view.getUint8(pos + 4);
    pos += 5;
    if (numProps !== 4) throw new RangeError(`lazer: expected 4 props, got ${numProps}`);
    let price = 0n;
    let exponent = 0;
    let confidence = 0n;
    let tsUs = 0n;
    for (let p = 0; p < numProps; p++) {
      const pid = view.getUint8(pos);
      pos += 1;
      switch (pid) {
        case 0:
          price = view.getBigInt64(pos);
          pos += 8;
          break;
        case 4:
          exponent = view.getInt16(pos);
          pos += 2;
          break;
        case 5:
          confidence = view.getBigUint64(pos);
          pos += 8;
          break;
        case 12: {
          const exists = view.getUint8(pos);
          pos += 1;
          if (exists !== 0) {
            tsUs = view.getBigUint64(pos);
            pos += 8;
          }
          break;
        }
        default:
          throw new RangeError(`lazer: unsupported property ${pid}`);
      }
    }
    feeds.push({ feedId, price, exponent, confidence, timestampUs: tsUs });
  }
  if (pos !== bytes.length) throw new RangeError('lazer: trailing bytes in payload');
  return { timestampUs, channel, feeds };
}
