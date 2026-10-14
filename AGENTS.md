# Repository Guidelines

TypeScript pusher skeleton for the Metric oracles — compressed lane (publish your own prices),
Pyth Lazer and Chainlink Data Streams relay lanes. `README.md` is the canonical walkthrough.

## Layout

- `src/` — encoding libs and per-lane oracle wrappers; `scripts/` — the numbered lane scripts
  (`0x` compressed, `1x` pyth, `2x` chainlink); `demo/` — the offline anvil demo and its deploy
  script; `test/` — vitest suites.
- Self-contained by design: nothing at build, test or demo time reads another repository. What
  the package needs from the oracle contracts is committed as verbatim copies, all pinned to the
  contracts commit in `demo/artifacts/SOURCE.json`: `demo/artifacts/*.json` (bytecode the demo
  deploys), `src/compressed/codebook.json`, `docs/*.md` (format specs) and
  `ci/retired-addresses.json`. Change them only with `tools/sync-contracts.mjs`, never by hand;
  `test/vectors.json` is frozen (generated from the contracts' Solidity, never hand-edited).
  Paths mentioned inside the vendored docs refer to the contracts repository, not this one.
- `skills/` — agent skills (`setup-compressed-pusher`, `setup-pyth-relayer`). Repo-relative paths
  inside a SKILL.md must be backtick-quoted — `test/skills.test.ts` checks they exist.

## Commands

- `npm ci && npm run fmt:check && npm run typecheck && npm test && npm run demo` — the full gate
  (the demo needs Foundry's anvil). Also `node ci/check-doc-addresses.mjs`.
- `CONTRACTS_DIR=<built contracts checkout> npm run sync:contracts [-- --check]` — refresh (or
  drift-check) the vendored copies; follow with the full gate and commit the result together.

## Conventions

- Every file opens with a header mini-doc (purpose, intent, what happens, env consumed) — keep it
  when editing, extend it when adding files.
- Keys and tokens only via env; scripts never print them.

## Agent skills

When asked to publish MM prices into the compressed oracle, follow
`skills/setup-compressed-pusher/SKILL.md`. When asked to relay Pyth Lazer updates, follow
`skills/setup-pyth-relayer/SKILL.md`. There is no Chainlink skill yet: for Data Streams relaying
follow the README's Chainlink section (scripts 20/21); that lane has no offline rehearsal.
