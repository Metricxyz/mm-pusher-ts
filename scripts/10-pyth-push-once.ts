// SPDX-License-Identifier: MIT
/**
 * EDUCATIONAL walkthrough — relay ONE Lazer-signed update into PythOracle.
 *
 * The relayer never signs price data: the Lazer signature inside the envelope is the
 * only trust anchor, and ANYONE can push a genuine envelope. The calldata, the property
 * set the subscription requests and the checks that revert a push are specified in
 * docs/relay-payload-format.md ("Pyth Lazer push").
 * The 1-wei verification fee is paid from the ORACLE's balance, not by the sender: below
 * 1 wei every push reverts (with no reason data), and this script stops before relaying.
 * `set -a; . ./.env; set +a; cast balance "$PYTH_ORACLE_ADDRESS" --rpc-url "$RPC_URL"` shows
 * the balance; a plain transfer to the oracle tops it up (its `receive()` is payable).
 *
 * Input modes:
 *   file  — LAZER_UPDATE_FILE points at a hex envelope (the offline demo path)
 *   https — LAZER_HTTP_URL + LAZER_ACCESS_TOKEN fetch the latest signed update from Lazer
 *
 * What happens: obtains a signed envelope (from a file, or a one-shot HTTPS fetch to the
 * Lazer service); recovers the feed-id list from the payload itself (never from env — the
 * calldata's id order must match the payload's own order); checks that the oracle's
 * balance covers the 1-wei verification fee; relays via `relayUpdate`; then, for every
 * feed in the payload, reads it back through the gated `price()` call and cross-checks
 * mid/spread/refTime against a local mirror of the contract's normalization.
 *
 * Flags:
 *   --send  send the relay and read it back; without it the relay is only simulated
 * Env:
 *   RPC_URL              RPC endpoint of the target chain
 *   PUSHER_PRIVATE_KEY   key that sends the relay
 *   PYTH_ORACLE_ADDRESS  PythOracle address
 *   LAZER_UPDATE_FILE    file mode: path to a hex-encoded signed update; when set, the
 *                        https variables are not read
 *   LAZER_HTTP_URL       https mode: Lazer latest-price endpoint
 *   LAZER_ACCESS_TOKEN   https mode: Lazer access token (issued by Pyth)
 *   LAZER_FEED_IDS       https mode: comma-separated Lazer uint32 feed ids to request
 *                        (default 1,2)
 * Run: npx tsx --env-file=.env scripts/10-pyth-push-once.ts [--send]
 *
 * Place in the package: pyth lane, step 0 — the one-shot counterpart to script 11's WS
 * loop; both share `relayUpdate` from `src/pyth/oracle.ts` as their relay core.
 * `demo/anvil-demo.sh` runs this in file mode against a demo-signed envelope from
 * `demo/build-demo-update.ts`.
 */
import { readFileSync } from 'node:fs';
import type { Address, Hex } from '../src/common/types.js';
import { parseEnvelope, parsePayload } from '../src/pyth/lazer.js';
import { getOracleBalance, readPythPrice, relayUpdate } from '../src/pyth/oracle.js';
import { envOr, requireEnv } from '../src/common/env.js';
import { makeClients } from '../src/common/clients.js';
import { dryRunNotice, sendRequested } from '../src/common/tx.js';

const oracle = requireEnv('PYTH_ORACLE_ADDRESS') as Address;
const clients = await makeClients({
  rpcUrl: requireEnv('RPC_URL'),
  privateKey: requireEnv('PUSHER_PRIVATE_KEY') as Hex,
});

// ── 1. obtain a SIGNED update ──
let signedUpdate: Hex;
const file = envOr('LAZER_UPDATE_FILE', '');
if (file) {
  signedUpdate = readFileSync(file, 'utf8').trim() as Hex;
} else {
  const url = requireEnv('LAZER_HTTP_URL');
  const token = requireEnv('LAZER_ACCESS_TOKEN');
  const ids = envOr('LAZER_FEED_IDS', '1,2').split(',').map(Number);
  // The EXACT property set the oracle expects, in the evm delivery format.
  const res = await fetch(url, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      priceFeedIds: ids,
      properties: ['price', 'exponent', 'confidence', 'feedUpdateTimestamp'],
      formats: ['evm'],
      jsonBinaryEncoding: 'hex', // the EVM blob as hex
      channel: 'real_time',
    }),
  });
  if (!res.ok) throw new Error(`lazer http ${res.status}: ${await res.text()}`);
  const body = (await res.json()) as { evm?: { data?: string; encoding?: string } };
  if (!body.evm?.data) throw new Error('lazer response carries no evm payload');
  // The response names its encoding: hex is used as is, base64 is decoded.
  const raw = body.evm.data;
  signedUpdate = (
    body.evm.encoding === 'base64'
      ? `0x${Buffer.from(raw, 'base64').toString('hex')}`
      : raw.startsWith('0x')
        ? raw
        : `0x${raw}`
  ) as Hex;
}

// ── 2. the feed-id list comes FROM the payload itself, in order ──
const parsed = parsePayload(parseEnvelope(signedUpdate).payload);
const feedIds = parsed.feeds.map((f) => f.feedId);
console.log(`relaying feeds [${feedIds}] (payload ts ${parsed.timestampUs}us)`);

// ── 3. fee balance sanity, then relay ──
const balance = await getOracleBalance(clients.provider, oracle);
if (balance < 1n) {
  console.error(
    `ORACLE BALANCE EMPTY (${balance} wei): the 1-wei verification fee cannot be paid. Top up with a plain transfer.`,
  );
  process.exit(1);
}
const receipt = await relayUpdate(clients, oracle, feedIds, signedUpdate, sendRequested());
if (!receipt) {
  dryRunNotice('the relay');
  process.exit(0);
}
console.log(`relayed in tx ${receipt.hash} (gas ${receipt.gasUsed})`);

// ── 4. verify through the gated read path (price normalized to 8 decimals) ──
let failed = false;
for (const feed of parsed.feeds) {
  const got = await readPythPrice(clients.provider, oracle, feed.feedId);
  if (!got) {
    console.error(`feed ${feed.feedId}: still FeedNotFound after the push`);
    failed = true;
    continue;
  }
  // normalization mirror of LazerConsumer._normalize: price * 10^(exponent + 8),
  // spread0 = ceil(SPREAD_SCALE * conf / price) saturated at MAX_REAL_SPREAD.
  //
  // SPREAD_SCALE is 1e6: spread0 is in 0.01-bps units, not whole bps. The cap is 65534
  // (type(uint16).max - 1), one below the 65535 stall sentinel, so a saturated spread stays
  // distinguishable from a stalled feed.
  const SPREAD_SCALE = 1_000_000n;
  const MAX_REAL_SPREAD = 65_534n;
  const totalExpo = feed.exponent + 8;
  const wantMid =
    totalExpo >= 0 ? feed.price * 10n ** BigInt(totalExpo) : feed.price / 10n ** BigInt(-totalExpo);
  const spreadU = (SPREAD_SCALE * feed.confidence + feed.price - 1n) / feed.price;
  const wantSpread0 = spreadU > MAX_REAL_SPREAD ? MAX_REAL_SPREAD : spreadU;
  const wantRefSec = feed.timestampUs / 1_000_000n;
  const ok =
    got.mid === wantMid &&
    got.spread0 === wantSpread0 &&
    got.spread1 === 0xffff &&
    got.refTimeSec === wantRefSec;
  if (!ok) {
    console.error(`feed ${feed.feedId}: readback mismatch`, {
      want: { wantMid, wantSpread0, wantRefSec },
      got,
    });
    failed = true;
  } else {
    console.log(
      `feed ${feed.feedId} verified: mid ${got.mid}, spread0 ${got.spread0} (0.01-bps), ref ${got.refTimeSec}s`,
    );
  }
}
process.exit(failed ? 1 : 0);
