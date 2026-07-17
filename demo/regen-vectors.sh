#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# Regenerates test/vectors.json from the repo's own Solidity. Run from anywhere.
set -euo pipefail
cd "$(dirname "$0")/../../.."   # repo root
forge script examples/mm-pusher-ts/demo/GenerateVectors.s.sol -vv |
  grep -o '{"lazerEnvelope".*}' > examples/mm-pusher-ts/test/vectors.json
cat examples/mm-pusher-ts/test/vectors.json
