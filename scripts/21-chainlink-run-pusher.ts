// SPDX-License-Identifier: MIT
/**
 * PRODUCTION SKELETON — subscribe to Chainlink Data Streams over WebSocket and relay every
 * signed report into ChainlinkOracle. The relay core (`relayReport`) is exactly what script
 * 20 exercises against a single REST-fetched report; this file only adds the WS shell.
 *
 * High Frequency Streams ("Streams Ultra") push a report every ~40-50ms with millisecond
 * timestamps. The oracle stores the newest report per feed, so a sequential relay that
 * keeps only the latest queued report per feed is safe (skipped intermediates are
 * harmless). Every report in one run carries the same version tag. Frames that
 * `decodeReport` cannot decode (v4 reports among them) are dropped. It exits when the WS
 * closes; run it under a supervisor that restarts it.
 *
 * Flags:
 *   --send  send the relays; without it every relay is only simulated
 * Env:
 *   RPC_URL                   RPC endpoint of the target chain
 *   PUSHER_PRIVATE_KEY        key that sends the relays
 *   CHAINLINK_ORACLE_ADDRESS  ChainlinkOracle address
 *   DATA_STREAMS_WS_URL       Data Streams WebSocket endpoint
 *   DATA_STREAMS_WS_PATH      WS handshake path (default /api/v1/ws); High Frequency Streams
 *                             (0x1…) and HA accounts need /api/v2/ws — v1 rejects the
 *                             handshake for HFS feeds with HTTP 400
 *   DATA_STREAMS_API_KEY      Data Streams API key (your Streams "User ID")
 *   DATA_STREAMS_API_SECRET   Data Streams API secret (your Streams "Secret")
 *   CHAINLINK_FEED_IDS        comma-separated feed ids: standard v3 (0x0003…) or High Frequency
 *                            Streams (0x1…)
 *   CL_VERIFIER_TAG           VerifierProxy version tag, one hex byte prepended to every report
 *                             (default 50 = v0.5.0, the only tag the production ChainlinkOracle
 *                             registers; `verifierTags()` lists a deployment's tags)
 *   MAX_ITERATIONS            stop after this many relays; 0 = run until the WS closes or
 *                            SIGINT/SIGTERM (default 0)
 * Run: npx tsx --env-file=.env scripts/21-chainlink-run-pusher.ts [--send]
 *
 * Place in the package: chainlink lane, the production-shaped counterpart to script 20's
 * one-shot walkthrough. Not runnable offline (needs a live Data Streams WS endpoint).
 */
import type { Address, Hex } from '../src/common/types.js';
import { makeClients } from '../src/common/clients.js';
import { describeRevert } from '../src/common/errors.js';
import { envInt, envOr, requireEnv } from '../src/common/env.js';
import { decodeReport, streamReports, type StreamsConfig } from '../src/chainlink/streams.js';
import { relayReport, TAG_V050 } from '../src/chainlink/oracle.js';
import { sendRequested } from '../src/common/tx.js';

const send = sendRequested();
const oracle = requireEnv('CHAINLINK_ORACLE_ADDRESS') as Address;
const feedIds = requireEnv('CHAINLINK_FEED_IDS')
  .split(',')
  .map((s) => s.trim() as Hex);
const maxIterations = envInt('MAX_ITERATIONS', 0);
const verifierTag = process.env.CL_VERIFIER_TAG
  ? Number.parseInt(process.env.CL_VERIFIER_TAG, 16)
  : TAG_V050;
const streams: StreamsConfig = {
  apiKey: requireEnv('DATA_STREAMS_API_KEY'),
  apiSecret: requireEnv('DATA_STREAMS_API_SECRET'),
  restUrl: '', // unused in the WS loop
  wsUrl: requireEnv('DATA_STREAMS_WS_URL'),
  wsPath: envOr('DATA_STREAMS_WS_PATH', '/api/v1/ws'),
};
const clients = await makeClients({
  rpcUrl: requireEnv('RPC_URL'),
  privateKey: requireEnv('PUSHER_PRIVATE_KEY') as Hex,
});

let stopping = false;
process.on('SIGINT', () => (stopping = true));
process.on('SIGTERM', () => (stopping = true));

// Newest pending report per feed id (skipped intermediates are harmless — the oracle keeps
// only the latest per feed).
const latest = new Map<string, Hex>();
const stop = streamReports(
  streams,
  feedIds,
  (fullReport) => {
    try {
      latest.set(decodeReport(fullReport).feedId.toLowerCase(), fullReport);
    } catch {
      /* undecodable frame — ignore */
    }
  },
  (code) => {
    console.error(
      `data streams ws closed (${code}) — exiting; run under a supervisor that restarts`,
    );
    stopping = true;
  },
);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let relayed = 0;
let consecutiveFailures = 0;
// SEQUENTIAL relay: one in-flight tx at a time; drain the newest report per feed.
while (!stopping && (maxIterations === 0 || relayed < maxIterations)) {
  const entry = latest.entries().next();
  if (entry.done) {
    await sleep(20);
    continue;
  }
  const [key, fullReport] = entry.value;
  latest.delete(key);
  try {
    const receipt = await relayReport(clients, oracle, fullReport, verifierTag, send);
    relayed += 1;
    consecutiveFailures = 0;
    console.log(
      receipt
        ? `[${relayed}] relayed ${key} tx=${receipt.hash}`
        : `[${relayed}] simulated ${key} (nothing sent)`,
    );
  } catch (err) {
    consecutiveFailures += 1;
    const backoffMs = Math.min(30_000, 1000 * 2 ** Math.min(consecutiveFailures, 5));
    console.error(
      `relay failed (${consecutiveFailures} in a row), backing off ${backoffMs}ms: ${describeRevert(err)}`,
    );
    if (consecutiveFailures >= 5) console.error('ALERT: chainlink relay failing repeatedly'); // HOOK POINT
    await sleep(backoffMs);
  }
}
stop();
console.log('relay stopped cleanly.');
