// SPDX-License-Identifier: MIT
/**
 * LIVE integration test against the DEPLOYED ChainlinkOracle + the real Chainlink
 * Data Streams API. Skipped by default — it hits the network. Run it explicitly:
 *
 *   npm run test:live          (sets RUN_LIVE=1)
 *
 * Reads config from the environment (loaded from `.env` if present):
 *   RPC_URL                      chain the oracle lives on (default: Base mainnet)
 *   CHAINLINK_ORACLE_ADDRESS     deployed oracle (default: the production CREATE3 address)
 *   DATA_STREAMS_REST_URL        default: https://api.dataengine.chain.link
 *   DATA_STREAMS_API_KEY/SECRET  your Streams credentials (required for the API cases)
 *
 * What it proves without spending gas:
 *   1. the deployed oracle is reachable and is the Data Streams oracle (kind/version),
 *      wired to a non-zero VerifierProxy;
 *   2. the Data Streams HMAC auth works (feed list is non-empty);
 *   3. a real v3 (0x0003…) report fetches, decodes, and matches its feed id;
 *   4. the gated from-less `price()` read path works against the live contract
 *      (returns the price, or null = FeedNotFound if nothing has been pushed yet).
 *
 * The actual on-chain push is a separate, opt-in case (RUN_LIVE_PUSH=1 + a funded
 * PUSHER_PRIVATE_KEY): Data Streams verification bills a DON fee in `feeToken`, which
 * the oracle must be able to cover — see the note on that test.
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
import { readChainlinkPrice, relayReport } from '../src/chainlink/oracle.js';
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

const RUN = process.env.RUN_LIVE === '1';
const RPC_URL = process.env.RPC_URL || 'https://mainnet.base.org';
const ORACLE = (process.env.CHAINLINK_ORACLE_ADDRESS ||
  '0xABb3930Ac4f558F207015C6Fc510e570cD516A33') as Address;
const streams: StreamsConfig = {
  apiKey: process.env.DATA_STREAMS_API_KEY || '',
  apiSecret: process.env.DATA_STREAMS_API_SECRET || '',
  restUrl: process.env.DATA_STREAMS_REST_URL || 'https://api.dataengine.chain.link',
  wsUrl: process.env.DATA_STREAMS_WS_URL || 'wss://ws.dataengine.chain.link',
};
const haveCreds = streams.apiKey !== '' && streams.apiSecret !== '';

const ORACLE_ABI = [
  'function kind() view returns (string)',
  'function version() view returns (string)',
  'function verifierProxy() view returns (address)',
];

describe.skipIf(!RUN)('chainlink live — deployed oracle + Data Streams', () => {
  let provider: JsonRpcProvider;
  beforeAll(() => {
    provider = new JsonRpcProvider(RPC_URL, undefined, { cacheTimeout: -1 });
  });

  it('deployed oracle is the Data Streams oracle, wired to a verifier', async () => {
    const oracle = new Contract(ORACLE, ORACLE_ABI, provider);
    expect(await oracle.kind()).toBe('chainlink-datastreams');
    expect(String(await oracle.version())).toMatch(/^\d+\.\d+\.\d+/);
    expect(String(await oracle.verifierProxy()).toLowerCase()).not.toBe(
      '0x0000000000000000000000000000000000000000',
    );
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
      const onchain = await readChainlinkPrice(provider, ORACLE, decoded.feedId);
      if (onchain !== null) {
        expect(typeof onchain.mid).toBe('bigint');
        expect(typeof onchain.refTimeSec).toBe('bigint');
      }
    },
  );

  // Opt-in: an ACTUAL on-chain push. Needs RUN_LIVE_PUSH=1 and a funded PUSHER_PRIVATE_KEY on the
  // oracle's chain. NOTE: Data Streams `verify` bills a DON fee in the oracle's `feeToken`; the push
  // reverts unless the oracle can cover that fee. Left off by default so the suite never spends gas.
  const canPush =
    process.env.RUN_LIVE_PUSH === '1' &&
    haveCreds &&
    /^0x[0-9a-fA-F]{64}$/.test(process.env.PUSHER_PRIVATE_KEY || '');
  it.skipIf(!canPush)('relays a real report on-chain and reads it back', async () => {
    const clients = await makeClients({
      rpcUrl: RPC_URL,
      privateKey: process.env.PUSHER_PRIVATE_KEY as Hex,
    });
    const feeds = await listFeeds(streams);
    const feedId = feeds.find((f) => f.startsWith('0x0003')) as Hex;
    const report = await fetchLatestReport(streams, feedId);
    const decoded = decodeReport(report.fullReport);

    await relayReport(clients, ORACLE, report.fullReport);

    const got = await readChainlinkPrice(provider, ORACLE, decoded.feedId);
    expect(got).not.toBeNull();
    expect(got!.mid).toBe(decoded.benchmarkPrice / 10n ** 10n); // 18-dec → 8-dec
  });
});
