# mm-pusher-ts — market-maker pusher skeleton

A self-contained, copyable TypeScript skeleton for the push paths of the Metric oracles in
[oracle-contracts](https://github.com/Metricxyz/oracle-contracts):

- **Compressed lane** (`CompressedOracleV1`) — you are the _price source_: derive your
  registrationless feedIds, encode prices/spreads into 32-byte slot words, push them.
- **Pyth lane** (`PythOracle`) — you are a _relayer_: forward Pyth-Lazer-signed updates
  verbatim; the Lazer signature is the only trust anchor.
- **Chainlink lane** (`ChainlinkOracle`) — you are a _relayer_: forward Chainlink Data Streams
  DON-signed reports verbatim; the DON signature (checked via the VerifierProxy) is the anchor.

Runtime dependencies: [ethers](https://docs.ethers.org/v6/) and
[ws](https://github.com/websockets/ws) (the WebSocket client of the relay loops). Node >= 22.

## Run the offline demo

```bash
npm ci
npm test        # unit tests with pinned vectors and ABI checks against the vendored artifacts
npm run demo    # anvil: deploys the compressed and Pyth oracles, runs their scripts, verifies readbacks
```

Expected: vitest reports every test passed and `test/chainlink-live.test.ts` skipped; the demo
ends with `demo OK`. The demo stops at the first step that exits non-zero and prints that step's
error.

The demo needs [Foundry](https://getfoundry.sh/)'s `anvil` and `cast`. It deploys the vendored contracts on a local chain,
runs the compressed and Pyth scripts below against them and checks every push by readback. The
Chainlink lane has no offline demo; see [Live checks](#live-checks).

## Vendored contract outputs

Nothing here depends on another repository at build, test or demo time. What the package needs
from oracle-contracts is committed as copies pinned to the commit in
[`demo/artifacts/SOURCE.json`](demo/artifacts/SOURCE.json): the ABI and bytecode the demo
deploys, the spread codebook (`src/compressed/codebook.json`) and the five format pages under
`docs/`. `SOURCE.json` also records each artifact's licenses and the oracle rows of
oracle-contracts' `docs/DEPLOYMENTS.md`, whose addresses are the defaults in `.env.example`.
`tools/sync-contracts.mjs` is the only way the copies change; its header documents its use.

## Layout

| Path              | What it is                                                                     |
| ----------------- | ------------------------------------------------------------------------------ |
| `src/compressed/` | encoding libs (u64x32, codebook, slot word, feedId) + oracle wrapper           |
| `src/pyth/`       | Lazer payload/envelope codec + relay core + gated readback                     |
| `src/chainlink/`  | Data Streams client (HMAC auth, REST/WS) + report decode + relay core          |
| `src/common/`     | env, clients, transaction submission, revert diagnostics                       |
| `scripts/0x-*.ts` | compressed lane: derive, delegate, push-once, run-pusher, guard, signed update |
| `scripts/1x-*.ts` | pyth lane: push-once (file/HTTPS), WS relay loop                               |
| `scripts/2x-*.ts` | chainlink lane: push-once (REST), WS relay loop                                |
| `demo/`           | anvil demo + local deploy script; `demo/artifacts/` vendored oracle bytecode   |
| `docs/`           | wire-format specs (compressed lane, relay payloads), copied byte for byte      |
| `skills/`         | agent skills: `setup-compressed-pusher`, `setup-pyth-relayer`                  |
| `ci/`, `tools/`   | address gate; `sync-contracts.mjs` refreshes the vendored copies               |

## Configure and send

- The scripts read their configuration from the environment. Copy `.env.example` to `.env`, fill
  in the lane you run, and pass the file with `npx tsx --env-file=.env`. `.env.example` holds the
  production oracle addresses.
- Each script's header documents its flags and every variable it reads.
- A script under `scripts/` that writes on-chain only simulates its transactions
  (`eth_estimateGas`) and sends nothing unless the command line carries `--send`. Run it without
  `--send` first.

## Compressed lane (publish your own prices)

```bash
npx tsx --env-file=.env scripts/01-derive-feed-id.ts           # your feedIds (no registration step exists)
npx tsx --env-file=.env scripts/02-authorize-pusher.ts --send  # OPTIONAL: delegate a hot pusher key
npx tsx --env-file=.env scripts/03-push-once.ts --send         # one push, verified by readback
npx tsx --env-file=.env scripts/05-set-price-guard.ts --send   # min/max guard (creator key)
npx tsx --env-file=.env scripts/04-run-pusher.ts --send        # production loop — replace PriceSource with your data
```

Expected: 01 prints four feedIds, each `verified on-chain`; without `--send` a writing script ends
with `dry run: … nothing sent`; with `--send`, 02, 03 and 05 end with a verified readback (each
header says what it checks) and 04 logs one `pushed` line per push, reading back only with
`VERIFY_READBACK=1`. A mismatch or revert: the Troubleshooting table of
`skills/setup-compressed-pusher/SKILL.md`.

Read [`docs/oracle-packet-structure.md`](docs/oracle-packet-structure.md) and
[`docs/slot-structure.md`](docs/slot-structure.md) before the first push: the slot is overwritten
whole, and a word that is not strictly newer than the stored slot is ignored without a revert, so a
successful transaction can leave a feed unchanged. Spreads are 0.01-bps units
([`docs/codebook.md`](docs/codebook.md)); passing whole bps makes every spread 100x too small before
the codebook rounds it up (10 bp becomes 0.12 bp), which quotes the LP inside the market. Prices
quantize as [`docs/u64x32.md`](docs/u64x32.md) describes; script 03 prints the quantized values
before it sends. The encoder (`src/compressed/`) rounds spreads up
to the next table entry, takes `'empty'` for an unused position, and `pushTimestampMs` times each
word so that the oracle's future-timestamp check passes.

`updateBySignature` (script 06) is the relay variant: the creator signs the word offline, anyone
submits it; with `--send` it ends with a verified readback too.

## Pyth lane (relay Lazer updates)

Needs a Pyth Lazer access token (issued by Pyth; see the
[Pyth Lazer documentation](https://docs.pyth.network/price-feeds/pro)).
[`docs/relay-payload-format.md`](docs/relay-payload-format.md) specifies the calldata, the
property set the subscription requests and the checks that revert a push; the header of
`scripts/10-pyth-push-once.ts` covers the 1-wei fee the oracle pays from its own balance.

```bash
npx tsx --env-file=.env scripts/10-pyth-push-once.ts --send    # one relay, verified via the gated read
npx tsx --env-file=.env scripts/11-pyth-run-pusher.ts --send   # WS subscribe -> relay loop (run under a supervisor)
```

Expected: with `--send`, 10 prints `feed <id> verified` for every feed in the update and 11 logs
one `relayed` line per relay; 11 reads nothing back, so monitor the feeds' age separately. A
mismatch or revert: the Troubleshooting table of `skills/setup-pyth-relayer/SKILL.md`.

## Chainlink Data Streams lane (relay DON-signed reports)

Needs Data Streams API credentials (your Streams "User ID" = API key, "Secret" = API secret; see
the [Data Streams documentation](https://docs.chain.link/data-streams)).

```bash
npx tsx --env-file=.env scripts/20-chainlink-push-once.ts --send   # fetch latest report (REST) -> relay -> gated read
npx tsx --env-file=.env scripts/21-chainlink-run-pusher.ts --send  # WS subscribe -> relay loop (run under a supervisor)
```

Expected: with `--send`, 20 prints `feed <id> verified` and 21 logs one `relayed` line per
report; 21 reads nothing back. A readback mismatch exits 20 non-zero with both values; a revert
prints the RPC error.

The relay prepends a one-byte VerifierProxy version tag to the raw `fullReport`, as
[`docs/relay-payload-format.md`](docs/relay-payload-format.md) specifies; the relayer pays only gas.

### Live checks

`npm run test:live` checks the deployed ChainlinkOracle, your Data Streams credentials, a live
report decode and the gated read, without a transaction; `npm run test:live:push` also relays one
report with a funded `PUSHER_PRIVATE_KEY`. Both read `.env`; `npm test` and CI skip them.
`test/chainlink-live.test.ts` lists the variables.

## Readback

The scripts read `PythOracle` and `ChainlinkOracle` back with a from-less `eth_call` of
`price(feedId, address(0))`; `src/pyth/oracle.ts` and `src/chainlink/oracle.ts` describe the
call. `CompressedOracleV1` serves `getOracleData` to anyone.

## Running in production

- Keys and tokens come only from the environment; the scripts never print them.
- The loops are skeletons: sequential nonce handling (send → await receipt), exponential backoff,
  graceful shutdown, an alert hook after 5 consecutive failures. Cadence policy is YOUR business
  logic — replace the fixed interval.
- Gas: every accepted update is a storage write; `pushSlots` takes an array of words, so one
  transaction can update several slots.
- Stuck transactions: the loops send and await the receipt with no timeout; a transaction stuck in
  the mempool blocks the loop until it is mined. The skeleton does not replace a stuck transaction
  with a higher-fee one on the same nonce — add your own replacement policy for production.

## License

MIT, except the vendored contract outputs, which keep their sources' licenses. Each artifact's
entry in `demo/artifacts/SOURCE.json` records its license and lists the license texts of all its
sources, copied to `demo/artifacts/licenses/`: oracle-contracts' BUSL-1.1 and MIT,
OpenZeppelin's MIT and Pyth's Apache-2.0. `CompressedOracleV1` is BUSL-1.1; `PythLazer` is
Apache-2.0, the license of Pyth's `pyth-crosschain` repository it is built from. The pages under
`docs/` are oracle-contracts' MIT pages. The bytecode is included only so the offline demo can
run.
