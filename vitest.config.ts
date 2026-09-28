// SPDX-License-Identifier: MIT
/**
 * Vitest config — only this package's own suites under test/.
 *
 * Purpose: keep vitest's default test glob from walking into the
 * lib/smart-contracts-poc submodule, which ships its own TypeScript tests
 * (and, at older pins, a full copy of this package's tests).
 */
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { include: ['test/**/*.test.ts'] },
});
