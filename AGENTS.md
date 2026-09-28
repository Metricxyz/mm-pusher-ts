# Repository Guidelines

TypeScript pusher skeleton for the Metric oracles — compressed lane (publish your own prices),
Pyth Lazer and Chainlink Data Streams relay lanes. `README.md` is the canonical walkthrough.

## Layout

- `src/` — encoding libs and per-lane oracle wrappers; `scripts/` — the numbered lane scripts
  (`0x` compressed, `1x` pyth, `2x` chainlink); `demo/` — the offline anvil demo, its Foundry
  deploy script and the pinned-vector generator; `test/` — vitest suites.
- `lib/smart-contracts-poc` — the oracle contracts as a pinned git submodule. The demo deploys
  them, `test/codebook.test.ts` checks the committed codebook copy against them, and
  `ci/check-doc-addresses.mjs` reads their retired-address registry. Run
  `git submodule update --init --recursive` after cloning.
- `skills/` — agent skills (`setup-compressed-pusher`, `setup-pyth-relayer`). Repo-relative paths
  inside a SKILL.md must be backtick-quoted — `test/skills.test.ts` checks they exist.

## Commands

- `npm ci && npm run fmt:check && npm run typecheck && npm test && npm run demo` — the full gate
  (the demo needs Foundry's anvil + forge). Also `node ci/check-doc-addresses.mjs`.
- `npm run vectors:regen` — regenerate `test/vectors.json` from the contracts' Solidity; never
  hand-edit it.

## Conventions

- Every file opens with a header mini-doc (purpose, intent, what happens, env consumed) — keep it
  when editing, extend it when adding files.
- Keys and tokens only via env; scripts never print them.

## Agent skills

When asked to publish MM prices into the compressed oracle, follow
`skills/setup-compressed-pusher/SKILL.md`. When asked to relay Pyth Lazer updates, follow
`skills/setup-pyth-relayer/SKILL.md`. Creating a price provider is the `create-provider` skill in
smart-contracts-poc.
