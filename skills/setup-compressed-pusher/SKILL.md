---
name: setup-compressed-pusher
description: Stand up a market-maker pusher that publishes its own prices into CompressedOracleV1. Use when asked to "push our prices into the compressed oracle", "publish prices on-chain", "set up a compressed feed/pusher", or "become a price source".
---

# Set up a compressed-lane pusher

You are standing up the own-price push path on this repo (`mm-pusher-ts`). Its `README.md` is
the canonical walkthrough. Each script's header lists its flags and the variables it reads;
configure `.env` from those headers.

## Guardrails

- Secrets only via env (`.env` from `.env.example`, passed with `npx tsx --env-file=.env`); never
  echo keys.
- Rehearse on the offline demo first (`npm run demo`).
- Every script that writes on-chain only simulates unless it gets `--send`. Run each step without
  `--send` first, and add `--send` on a real chain only after the user confirms.
- Scripts 02, 03, 05 and 06 end a sending run with their own readback; treat a non-zero exit as
  failure even when the transaction succeeded. Script 04's header describes its readback.

## Format rules (read before pushing)

Read `docs/oracle-packet-structure.md`, `docs/slot-structure.md`, `docs/u64x32.md` and
`docs/codebook.md`. In one line each: the slot is overwritten whole; a word that is not strictly
newer than the stored slot is ignored without a revert; spreads are 0.01-bps units; prices and
spreads quantize — script 03 prints the quantized values before it sends, for the user to confirm.

## Steps

1. Prerequisites: Node ≥ 22, Foundry (for the demo), `npm ci`.
2. Offline rehearsal: `npm run demo` — the compressed and Pyth lanes must pass locally.
3. Configure `.env` with the variables listed in the headers of the scripts below.
4. Derive feedIds: `npx tsx --env-file=.env scripts/01-derive-feed-id.ts` (cross-checks
   on-chain). There is no registration step — a feed exists once its first update lands. Give
   the position feedIds to whoever creates the provider (provider creation is done in
   oracle-contracts).
5. OPTIONAL delegation (cold creator / hot pusher split):
   `npx tsx --env-file=.env scripts/02-authorize-pusher.ts`, then again with `--send`. Its header
   describes revocation. After delegating, set `CREATOR_ADDRESS` to the creator's address: scripts
   03 and 04 read back the namespace it names and default to the pusher's own.
6. First real push + verification: `npx tsx --env-file=.env scripts/03-push-once.ts`, then again
   with `--send` (non-zero exit = readback mismatch; stop and diagnose).
7. Guards: `npx tsx --env-file=.env scripts/05-set-price-guard.ts` with the user's `GUARD_MIN` /
   `GUARD_MAX`, then again with `--send`.
8. Production loop: adapt the `PriceSource` interface in `scripts/04-run-pusher.ts` to the MM's
   market data; run it with `--send` under a supervisor. Cadence policy is the MM's own decision —
   the skeleton only provides a fixed interval.

## Troubleshooting

| Symptom                       | Meaning                                                                          | Action                                                              |
| ----------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Revert `FutureTimestamp`      | word timed past block time plus the drift                                        | time words with `pushTimestampMs`; fix NTP                          |
| Tx ok but readback stale      | word not strictly newer than the stored slot                                     | ensure one pusher per slot, monotonic clock                         |
| Revert `BadCalldataLength`    | calldata does not match the fallback payload                                     | push through `pushSlots`                                            |
| Position reads price 0 / ts 0 | empty lane (spreads 65535), unpushed slot (spreads 0) or wrong `CREATOR_ADDRESS` | expected for unused positions; set `CREATOR_ADDRESS` when delegated |
| `dry run: … nothing sent`     | the command line has no `--send`                                                 | add `--send` after the user confirms                                |
