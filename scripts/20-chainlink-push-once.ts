// SPDX-License-Identifier: MIT
/**
 * EDUCATIONAL walkthrough — relay ONE Chainlink Data Streams report into ChainlinkOracle.
 *
 * The relayer never signs price data: the DON signature inside `fullReport` is the only
 * trust anchor, and ANYONE can relay a genuine report. There is no on-chain fee — the
 * oracle verifies the report through the Data Streams VerifierProxy registered under the
 * report's version tag (docs/relay-payload-format.md, "Chainlink Data Streams push").
 *
 * What happens: fetches the latest signed report for one feed from the Data Streams REST
 * API (HMAC auth); relays it via `relayReport`; then reads the feed back through the gated
 * from-less `price()` call and cross-checks the on-chain mid/refTime against the report's
 * own decoded benchmark price and observation time.
 *
 * Flags:
 *   --send  send the relay and read it back; without it the relay is only simulated
 * Env:
 *   RPC_URL                   RPC endpoint of the target chain
 *   PUSHER_PRIVATE_KEY        key that sends the relay
 *   CHAINLINK_ORACLE_ADDRESS  ChainlinkOracle address
 *   DATA_STREAMS_REST_URL     Data Streams REST endpoint
 *   DATA_STREAMS_API_KEY      Data Streams API key (your Streams "User ID")
 *   DATA_STREAMS_API_SECRET   Data Streams API secret (your Streams "Secret")
 *   CHAINLINK_FEED_ID         a standard v3 feed id (0x0003…); the REST latest-report
 *                             endpoint does not serve High Frequency Streams (0x1…) feeds
 *   CL_VERIFIER_TAG           VerifierProxy version tag, one hex byte prepended to every report
 *                             (default 50 = v0.5.0, the only tag the production ChainlinkOracle
 *                             registers; `verifierTags()` lists a deployment's tags)
 * Run: npx tsx --env-file=.env scripts/20-chainlink-push-once.ts [--send]
 *
 * Place in the package: chainlink lane, the one-shot counterpart to script 21's WS loop;
 * both share `relayReport` from `src/chainlink/oracle.ts` as their relay core.
 */
import type { Address, Hex } from '../src/common/types.js';
import { makeClients } from '../src/common/clients.js';
import { requireEnv } from '../src/common/env.js';
import {
  decodeReport,
  fetchLatestReport,
  refTimeSecondsOf,
  type StreamsConfig,
} from '../src/chainlink/streams.js';
import { readChainlinkPrice, relayReport, TAG_V050 } from '../src/chainlink/oracle.js';
import { dryRunNotice, sendRequested } from '../src/common/tx.js';

const PRICE_SCALE = 10n ** 10n; // Data Streams 18-dec → oracle 8-dec

const oracle = requireEnv('CHAINLINK_ORACLE_ADDRESS') as Address;
const feedId = requireEnv('CHAINLINK_FEED_ID') as Hex;
const verifierTag = process.env.CL_VERIFIER_TAG
  ? Number.parseInt(process.env.CL_VERIFIER_TAG, 16)
  : TAG_V050;
const streams: StreamsConfig = {
  apiKey: requireEnv('DATA_STREAMS_API_KEY'),
  apiSecret: requireEnv('DATA_STREAMS_API_SECRET'),
  restUrl: requireEnv('DATA_STREAMS_REST_URL'),
  wsUrl: '', // unused in push-once
};
const clients = await makeClients({
  rpcUrl: requireEnv('RPC_URL'),
  privateKey: requireEnv('PUSHER_PRIVATE_KEY') as Hex,
});

// ── 1. fetch the latest SIGNED report ──
const report = await fetchLatestReport(streams, feedId);
const decoded = decodeReport(report.fullReport);
console.log(
  `fetched ${decoded.resolution} report for ${decoded.feedId} ` +
    `(obs ${decoded.observationsTimestamp}, benchmark ${decoded.benchmarkPrice})`,
);

// ── 2. relay ──
const receipt = await relayReport(clients, oracle, report.fullReport, verifierTag, sendRequested());
if (!receipt) {
  dryRunNotice('the relay');
  process.exit(0);
}
console.log(`relayed in tx ${receipt.hash} (gas ${receipt.gasUsed})`);

// ── 3. verify through the gated read path (price normalized to 8 decimals) ──
const got = await readChainlinkPrice(clients.provider, oracle, decoded.feedId);
if (!got) {
  console.error(`feed ${decoded.feedId}: still FeedNotFound after the push`);
  process.exit(1);
}
const wantMid = decoded.benchmarkPrice / PRICE_SCALE; // 18-dec → 8-dec
const wantRefSec = refTimeSecondsOf(decoded);
const ok = got.mid === wantMid && got.refTimeSec === wantRefSec;
if (!ok) {
  console.error(`feed ${decoded.feedId}: readback mismatch`, {
    want: { wantMid, wantRefSec },
    got,
  });
  process.exit(1);
}
console.log(
  `feed ${decoded.feedId} verified: mid ${got.mid}, spread0 ${got.spread0} (0.01-bps), ref ${got.refTimeSec}s`,
);
process.exit(0);
