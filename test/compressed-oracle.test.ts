// SPDX-License-Identifier: MIT
import { hashMessage } from 'viem';
import { describe, expect, it } from 'vitest';
import { pusherConsentDigest, slotUpdateDigest } from '../src/compressed/oracle.js';
import vectors from './vectors.json';

const ORACLE = '0x1111111111111111111111111111111111111111' as const;
const PUSHER = '0x2222222222222222222222222222222222222222' as const;
const CREATOR = '0x3333333333333333333333333333333333333333' as const;

describe('compressed oracle signature digests (pinned from Solidity MessageHashUtils)', () => {
  it('pusher consent digest matches toEthSignedMessageHash pin', () => {
    const inner = pusherConsentDigest(31337n, ORACLE, 1800000000n, PUSHER, CREATOR);
    expect(hashMessage({ raw: inner })).toBe(vectors.consentDigest);
  });

  it('slot update digest matches toEthSignedMessageHash pin', () => {
    const inner = slotUpdateDigest(31337n, ORACLE, CREATOR, 0xabcdefn);
    expect(hashMessage({ raw: inner })).toBe(vectors.slotUpdateDigest);
  });
});
