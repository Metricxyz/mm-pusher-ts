---
name: setup-pyth-relayer
description: Stand up a relay that forwards Pyth-Lazer-signed price updates into PythOracle. Use when asked to "relay Pyth Lazer updates", "push Pyth prices on-chain", or "set up the pyth lane".
---

# Set up a Pyth Lazer relayer

You are standing up the relay path on this repo (`mm-pusher-ts`; see its `README.md`). The
relayer NEVER signs price data — the Lazer signature is the only trust anchor and anyone may push a
genuine envelope. Each script's header lists its flags and the variables it reads; configure `.env`
from those headers.

## Guardrails

- Secrets (keys, the Lazer access token) only via env (`.env` from `.env.example`, passed with
  `npx tsx --env-file=.env`); never echo them.
- Rehearse offline first: `npm run demo` exercises the relay core against a locally deployed
  `PythOracle`.
- Every script that writes on-chain only simulates unless it gets `--send`. Run each step without
  `--send` first, and add `--send` on a real chain only after the user confirms.
- Readback goes through the from-less `price()` call `src/pyth/oracle.ts` describes; script 10
  does it after a sending run.

## Relay rules

`docs/relay-payload-format.md` specifies the calldata, the property set the subscription requests
and the checks that revert a push. The header of `scripts/10-pyth-push-once.ts` covers the 1-wei
verification fee the oracle pays from its own balance, and how to check and top up that balance.

## Steps

1. Prerequisites: Node ≥ 22, Foundry (for the demo), `npm ci`, a Lazer access token (issued by
   Pyth), the Lazer uint32 feed ids to relay.
2. Offline rehearsal: `npm run demo`.
3. Configure `.env` with the variables listed in the headers of the scripts below.
4. One-shot relay + verification: `npx tsx --env-file=.env scripts/10-pyth-push-once.ts`
   (HTTPS mode), then again with `--send`. Non-zero exit = readback mismatch; stop and diagnose.
5. Production loop: `npx tsx --env-file=.env scripts/11-pyth-run-pusher.ts --send` under a
   supervisor (it exits when the WS closes). Stale/duplicate updates are dropped on-chain by the
   per-feed signed timestamp — the loop needs no bookkeeping. It reads nothing back; monitor the
   feeds' age separately.

## Troubleshooting

| Symptom                                         | Meaning                                             | Action                                               |
| ----------------------------------------------- | --------------------------------------------------- | ---------------------------------------------------- |
| Revert `UnexpectedPropsCount`/`UnknownProperty` | subscription property set differs from the oracle's | request the set `docs/relay-payload-format.md` names |
| Revert `FeedIdMismatch`                         | calldata id list order ≠ payload feed order         | derive ids from the payload (script 10 does)         |
| Push reverts with no reason data                | oracle balance below 1 wei                          | top up the ORACLE address                            |
| `FeedNotFound` on readback                      | feed has no data yet on this oracle                 | push first, then read                                |
| `dry run: … nothing sent`                       | the command line has no `--send`                    | add `--send` after the user confirms                 |
