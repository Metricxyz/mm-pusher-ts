// SPDX-License-Identifier: MIT
import {
  createPublicClient,
  createWalletClient,
  defineChain,
  http,
  type Chain,
  type Hex,
  type PublicClient,
  type WalletClient,
} from 'viem';
import { privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';

export interface Clients {
  publicClient: PublicClient;
  walletClient: WalletClient | null;
  account: PrivateKeyAccount | null;
  chainId: number;
  chain: Chain;
}

/** Builds viem clients against an arbitrary RPC: the chain object is synthesized from eth_chainId. */
export async function makeClients(opts: { rpcUrl: string; privateKey?: Hex }): Promise<Clients> {
  const transport = http(opts.rpcUrl);
  const probe = createPublicClient({ transport });
  const chainId = await probe.getChainId();
  const chain = defineChain({
    id: chainId,
    name: `chain-${chainId}`,
    nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 },
    rpcUrls: { default: { http: [opts.rpcUrl] } },
  });
  const publicClient = createPublicClient({ chain, transport });
  const account = opts.privateKey ? privateKeyToAccount(opts.privateKey) : null;
  const walletClient = account ? createWalletClient({ account, chain, transport }) : null;
  return { publicClient, walletClient, account, chainId, chain };
}
