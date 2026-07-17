// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';

describe('toolchain smoke', () => {
  it('runs vitest with ESM + bigint', () => {
    expect((1n << 56n) - 1n).toBe(72057594037927935n);
  });
});
