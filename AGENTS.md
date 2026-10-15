# Repository Guidelines

TypeScript pusher skeleton for the Metric oracles of Metricxyz/oracle-contracts — compressed lane
(publish your own prices), Pyth Lazer and Chainlink Data Streams relay lanes. `README.md` is the
canonical walkthrough.

## Layout

- `src/` — encoding libs and per-lane oracle wrappers; `scripts/` — the numbered lane scripts
  (`0x` compressed, `1x` pyth, `2x` chainlink); `demo/` — the offline anvil demo and its deploy
  script; `test/` — vitest suites.
- Self-contained: nothing at build, test or demo time reads another repository. What the package
  needs from oracle-contracts is committed as copies pinned to the commit in
  `demo/artifacts/SOURCE.json`: `demo/artifacts/*.json` (ABI and bytecode the demo deploys),
  `src/compressed/codebook.json` and the five format pages `docs/*.md`; `SOURCE.json` also records
  licenses and the oracle rows of oracle-contracts' `docs/DEPLOYMENTS.md`. Change them only with
  `tools/sync-contracts.mjs` (its header documents its use), never by hand.
- `test/vectors.json` holds pinned test values: two signature digests, and the Lazer envelope that
  oracle-contracts' `LazerTestPayload.defaultUpdate` builds. Never hand-edit it.
- `skills/` — agent skills (`setup-compressed-pusher`, `setup-pyth-relayer`). Repo-relative paths
  inside a SKILL.md must be backtick-quoted; `test/skills.test.ts` checks that they exist and that
  the skill's commands, flags and variables match the scripts' headers.

## Commands

- `npm ci && npm run fmt:check && npm run typecheck && npm test && npm run demo` — the full gate
  (the demo needs Foundry's anvil). Also `node ci/check-doc-addresses.mjs`.
- `npm run sync:contracts` — refresh the vendored copies (see `tools/sync-contracts.mjs`); follow
  with the full gate and commit the result together.

## Conventions

- Every source file opens with a header mini-doc (purpose, what happens, flags, env) — keep it when
  editing, extend it when adding files. A script's header is the one place that describes its
  flags and variables; `README.md` and the skills point to it.
- Outside the generated `demo/artifacts/SOURCE.json`, the deployed oracle addresses live only in
  `.env.example` (its three address lines are written by `tools/sync-contracts.mjs`); scripts read
  them from the environment. Wire formats live only in `docs/`; code and skills link to those
  pages.
- A script under `scripts/` that writes on-chain simulates by default and sends only with `--send`
  (`src/common/tx.ts`); the demo's deploy and stale-word scripts do nothing without `--send`.
- Keys and tokens only via env; scripts never print them.

## Agent skills

When asked to publish MM prices into the compressed oracle, follow
`skills/setup-compressed-pusher/SKILL.md`. When asked to relay Pyth Lazer updates, follow
`skills/setup-pyth-relayer/SKILL.md`. There is no Chainlink skill: for Data Streams relaying follow
the README's Chainlink section (scripts 20/21); that lane has no offline demo.
