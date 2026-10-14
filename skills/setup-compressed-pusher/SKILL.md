---
name: setup-compressed-pusher
description: Stand up a market-maker pusher that publishes its own prices into CompressedOracleV1. Use when asked to "push our prices into the compressed oracle", "publish prices on-chain", "set up a compressed feed/pusher", or "become a price source".
---

# Set up a compressed-lane pusher

You are standing up the own-price push path on this repo (`mm-pusher-ts`). Its `README.md` is
the canonical walkthrough; format references: `docs/oracle-packet-structure.md`, `docs/u64x32.md`,
`docs/codebook.md`, `docs/slot-structure.md`.

## Guardrails

- Secrets only via env (`.env` from `.env.example`); never echo keys.
- Rehearse EVERYTHING on the offline demo first (`npm run demo`)
  before touching a real chain. Get explicit user confirmation before the first mainnet push.
- Every push step ends with the script's own readback verification — treat a non-zero exit as
  failure even when the transaction succeeded (stale words are silently ignored on-chain).

## The four traps (read before pushing)

1. **The slot is overwritten WHOLE** — all 4 positions are re-encoded on every push; unused
   positions are `'empty'` (the 0xFF/0xFF sentinel — it reads back as the stall spread 65535, so
   providers halt on that lane).
2. **Timestamps must strictly increase per slot** — an older word is silently ignored; that is
   the only replay protection. Keep one pusher process per slot.
3. **Encoding quantizes** — U64x32 rounds the price down, the codebook rounds spreads UP to the
   next table entry. The scripts print the quantized values; confirm they are acceptable.
4. **Spreads are 0.01-bps units, NOT whole bps** — 100 = 1 bp, 10000 = 1% (the table's
   ceiling). Passing whole bps understates every spread 100x and quotes the LP inside the
   market. Multiply the MM's bps quotes by 100 before encoding.

## Steps

1. Prerequisites: Node ≥ 22, Foundry (for the demo), `npm ci`.
2. Offline rehearsal: `npm run demo` — the compressed and Pyth scenarios must pass locally.
3. Configure `.env`: `RPC_URL`, `COMPRESSED_ORACLE_ADDRESS` (canonical value in `.env.example` — deployed on
   all ten production chains), `PUSHER_PRIVATE_KEY`, `CREATOR_PRIVATE_KEY`, `SLOT_INDEX`.
4. Derive feedIds: `npx tsx scripts/01-derive-feed-id.ts` (cross-checks on-chain). There is no
   registration step — a feed exists once its first update lands. Give the position feedIds to
   whoever creates the provider (provider creation is done on the contracts side).
5. OPTIONAL delegation (cold creator / hot pusher split): `npx tsx scripts/02-authorize-pusher.ts`.
   Skip it and a key simply pushes into its own namespace. When you delegate, set `CREATOR_ADDRESS`
   to the creator's address so scripts 03/04 read back from the creator's namespace.
6. Revocation: the creator can revoke a delegated (e.g. compromised) pusher key at any time with
   `removePushers([pusher])`; a pusher can also self-revoke with `revokePusher()`. Both are calls
   on the oracle contract (no script wraps them — use `cast send`). After revocation the key
   pushes into its OWN namespace again.
7. First real push + verification: `npx tsx scripts/03-push-once.ts` (non-zero exit = readback
   mismatch; stop and diagnose).
8. Guards: `npx tsx scripts/05-set-price-guard.ts` with `GUARD_MIN` / `GUARD_MAX` set to the
   user's bounds (1e8-scaled prices); `POSITION_INDEX` selects the position.
9. Production loop: adapt the `PriceSource` interface in `scripts/04-run-pusher.ts` to the MM's
   market data; run under a supervisor. Cadence policy is the MM's own decision — the skeleton
   only provides a fixed interval.

## Troubleshooting

| Symptom                                       | Meaning                                     | Action                                      |
| --------------------------------------------- | ------------------------------------------- | ------------------------------------------- |
| Revert `FutureTimestamp`                      | local clock ahead of chain beyond the drift | fix NTP; retry                              |
| Tx ok but readback stale                      | timestamp not strictly newer                | ensure one pusher per slot, monotonic clock |
| Revert `BadCalldataLength`                    | calldata not `0x00` + N×32 bytes            | push via `pushSlots` (adds the zero byte)   |
| Readback mismatch after 02                    | readback used the pusher's namespace        | set `CREATOR_ADDRESS` to the creator        |
| Position reads price 0 / spreads 65535 / ts 0 | empty-lane sentinel (0xFF/0xFF)             | expected for unused positions               |
