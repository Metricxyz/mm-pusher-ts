// SPDX-License-Identifier: MIT
/**
 * LIVE integration test against the DEPLOYED ChainlinkOracle + the real Chainlink
 * Data Streams API. Skipped by default — it hits the network. Run it explicitly:
 *
 *   npm run test:live          (reads + Data Streams fetch — no gas)
 *   npm run test:live:push     (also broadcasts ONE real relay tx; needs a funded PUSHER_PRIVATE_KEY)
 *
 * Flags: none (the npm scripts set RUN_LIVE / RUN_LIVE_PUSH)
 * Env (loaded from `.env` if present):
 *   RUN_LIVE                  1 = run this file; `npm test` leaves it unset
 *   RUN_LIVE_PUSH             1 = also run the relay case
 *   RPC_URL                   RPC endpoint of the chain the oracle lives on
 *   CHAINLINK_ORACLE_ADDRESS  ChainlinkOracle address
 *   DATA_STREAMS_REST_URL     Data Streams REST endpoint (API cases)
 *   DATA_STREAMS_API_KEY      Data Streams API key (API cases)
 *   DATA_STREAMS_API_SECRET   Data Streams API secret (API cases)
 *   PUSHER_PRIVATE_KEY        funded key for the relay case
 *
 * What it proves without spending gas:
 *   1. the deployed oracle is reachable and is the Data Streams oracle (kind/version),
 *      with a VerifierProxy registered under the tag the relay uses (TAG_V050);
 *   2. the Data Streams HMAC auth works (feed list is non-empty);
 *   3. a real v3 (0x0003…) report fetches, decodes, and matches its feed id;
 *   4. the gated from-less `price()` read path works against the live contract
 *      (returns the price, or null = FeedNotFound if nothing has been pushed yet).
 *
 * The on-chain relay is a separate opt-in case (`npm run test:live:push` + a funded
 * PUSHER_PRIVATE_KEY). It broadcasts one real `updateReport` tx and prints its hash; when
 * the tx succeeds, it reads the report back. A fixed gasLimit skips gas estimation, so the
 * tx is mined and visible even when the verify reverts.
 */
import { existsSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { Contract, JsonRpcProvider } from 'ethers';
import {
  decodeReport,
  fetchLatestReport,
  listFeeds,
  type StreamsConfig,
} from '../src/chainlink/streams.js';
import { TAG_V050, buildUpdateCalldata, readChainlinkPrice } from '../src/chainlink/oracle.js';
import { makeClients } from '../src/common/clients.js';
import type { Address, Hex } from '../src/common/types.js';

// Best-effort load of the local .env (Node >= 20.12). Never throws in CI where it is absent.
try {
  if (existsSync(new URL('../.env', import.meta.url))) {
    process.loadEnvFile(new URL('../.env', import.meta.url));
  }
} catch {
  /* no .env — rely on the ambient environment */
}

// Public RPCs (e.g. bsc-dataseed.bnbchain.org) rate-limit and intermittently return a data-less
// CALL_EXCEPTION on a plain eth_call. Read calls are retried a few times.
async function retry<T>(fn: () => Promise<T>, attempts = 4, delayMs = 600): Promise<T> {
  let last: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  throw last;
}

const RUN = process.env.RUN_LIVE === '1';
const RPC_URL = process.env.RPC_URL ?? '';
const ORACLE = (process.env.CHAINLINK_ORACLE_ADDRESS ?? '') as Address;
const streams: StreamsConfig = {
  apiKey: process.env.DATA_STREAMS_API_KEY ?? '',
  apiSecret: process.env.DATA_STREAMS_API_SECRET ?? '',
  restUrl: process.env.DATA_STREAMS_REST_URL ?? '',
  wsUrl: '', // unused: the cases fetch over REST
};
const haveCreds = streams.apiKey !== '' && streams.apiSecret !== '' && streams.restUrl !== '';

const ORACLE_ABI = [
  'function kind() view returns (string)',
  'function version() view returns (string)',
  'function verifierByTag(uint8 tag) view returns (address proxy, bool supportsView)',
];

describe.skipIf(!RUN)('chainlink live — deployed oracle + Data Streams', () => {
  let provider: JsonRpcProvider;
  beforeAll(() => {
    if (!RPC_URL || !ORACLE) throw new Error('set RPC_URL and CHAINLINK_ORACLE_ADDRESS (.env)');
    provider = new JsonRpcProvider(RPC_URL, undefined, { cacheTimeout: -1 });
  });

  it('deployed oracle is the Data Streams oracle, wired to a verifier', async () => {
    const oracle = new Contract(ORACLE, ORACLE_ABI, provider);
    expect(await retry(() => oracle.kind())).toBe('chainlink-datastreams');
    expect(String(await retry(() => oracle.version()))).toMatch(/^\d+\.\d+\.\d+/);
    const [proxy] = await retry(() => oracle.verifierByTag(TAG_V050));
    expect(String(proxy).toLowerCase()).not.toBe('0x0000000000000000000000000000000000000000');
  });

  it.skipIf(!haveCreds)('Data Streams auth works (feed list is non-empty)', async () => {
    const feeds = await listFeeds(streams);
    expect(feeds.length).toBeGreaterThan(0);
    expect(feeds.some((f) => f.startsWith('0x0003'))).toBe(true); // standard v3 crypto stream
  });

  it.skipIf(!haveCreds)(
    'fetches + decodes a live v3 report and reads the oracle back',
    async () => {
      const feeds = await listFeeds(streams);
      const feedId = feeds.find((f) => f.startsWith('0x0003')); // v3 = price + bid/ask, seconds
      expect(feedId, 'account has no standard v3 feed to test with').toBeDefined();

      const report = await fetchLatestReport(streams, feedId as Hex);
      const decoded = decodeReport(report.fullReport);
      expect(decoded.feedId.toLowerCase()).toBe(feedId);
      expect(decoded.resolution).toBe('seconds');
      expect(decoded.benchmarkPrice).toBeGreaterThan(0n);

      // Gated, from-less read against the LIVE contract: null (never pushed) or a well-formed price.
      const onchain = await retry(() => readChainlinkPrice(provider, ORACLE, decoded.feedId));
      if (onchain !== null) {
        expect(typeof onchain.mid).toBe('bigint');
        expect(typeof onchain.refTimeSec).toBe('bigint');
      }
    },
  );

  // Opt-in: an ACTUAL on-chain relay. Run it with `npm run test:live:push` (that script sets both
  // RUN_LIVE=1 and RUN_LIVE_PUSH=1 — no shell-env needed) and a funded PUSHER_PRIVATE_KEY.
  const canPush =
    process.env.RUN_LIVE_PUSH === '1' &&
    haveCreds &&
    /^0x[0-9a-fA-F]{64}$/.test(process.env.PUSHER_PRIVATE_KEY || '');
  it.skipIf(!canPush)(
    'broadcasts a real relay tx on-chain (visible even if it reverts)',
    async () => {
      const clients = await makeClients({
        rpcUrl: RPC_URL,
        privateKey: process.env.PUSHER_PRIVATE_KEY as Hex,
      });
      const feeds = await listFeeds(streams);
      const feedId = feeds.find((f) => f.startsWith('0x0003')) as Hex;
      const report = await fetchLatestReport(streams, feedId);
      const decoded = decodeReport(report.fullReport);

      // Fixed gasLimit → ethers skips eth_estimateGas. The oracle calls the VerifierProxy's `verify`
      // with no value; if the verifier charges an on-chain fee, that CALL reverts, and an estimate
      // would abort BEFORE any tx is sent. A fixed limit forces the tx onto the chain so you can see
      // it (a revert is still a mined, visible tx — status 0).
      const tx = await clients.wallet!.sendTransaction({
        to: ORACLE,
        data: buildUpdateCalldata(report.fullReport),
        gasLimit: 2_000_000n,
      });
      console.log(`\n  sent ${tx.hash}`);
      const receipt = await tx.wait();
      console.log(`  mined in block ${receipt!.blockNumber}, status ${receipt!.status}`);
      expect(receipt).not.toBeNull(); // the tx is on-chain regardless of success/revert

      if (receipt!.status === 1) {
        const got = await retry(() => readChainlinkPrice(provider, ORACLE, decoded.feedId));
        expect(got).not.toBeNull();
        expect(got!.mid).toBe(decoded.benchmarkPrice / 10n ** 10n); // 18-dec → 8-dec
      } else {
        console.warn(
          '  tx REVERTED on-chain — e.g. a verifier fee the oracle does not pay; the hash is above.',
        );
      }
    },
    120_000,
  );
});
