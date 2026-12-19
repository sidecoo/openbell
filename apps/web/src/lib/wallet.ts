import {
  createPublicClient,
  createWalletClient,
  custom,
  fallback,
  http,
  isAddress,
  type Address,
  type Hex,
  type WalletClient,
} from "viem";
import { bscTestnet } from "viem/chains";
import { CHAIN_97_V2 } from "./v2Contracts";

export interface Eip1193Provider {
  request(args: { method: string; params?: unknown[] }): Promise<unknown>;
  on?(event: string, listener: (...args: unknown[]) => void): void;
  removeListener?(event: string, listener: (...args: unknown[]) => void): void;
}

declare global {
  interface Window {
    ethereum?: Eip1193Provider;
  }
}

export interface WalletSession {
  address: Address;
  chainId: number;
  isTestnet97: boolean;
}

let selectedProvider: Eip1193Provider | null = null;

export function getActiveEip1193Provider(): Eip1193Provider | null {
  if (selectedProvider) return selectedProvider;
  if (typeof window !== "undefined" && window.ethereum) return window.ethereum;
  return null;
}

export function getPublicTestnetClient(rpcUrl?: string) {
  const transport = rpcUrl
    ? http(rpcUrl, { timeout: 15_000, retryCount: 2 })
    : fallback([
        http(CHAIN_97_V2.rpcUrl, { timeout: 15_000, retryCount: 1 }),
        http(CHAIN_97_V2.fallbackRpcUrl, { timeout: 15_000, retryCount: 1 }),
      ]);
  return createPublicClient({
    chain: bscTestnet,
    transport,
  });
}

export function getActiveWalletClient(account: Address): WalletClient {
  const provider = getActiveEip1193Provider();
  if (!provider) throw new Error("No EIP-1193 browser wallet available.");
  return createWalletClient({
    account,
    chain: bscTestnet,
    transport: custom(provider),
  });
}

export async function connectInjectedWallet(): Promise<WalletSession> {
  const provider = getActiveEip1193Provider();
  if (!provider) {
    throw new Error(
      "No browser wallet detected. Install MetaMask or Rabby, or inspect all Live Chain-97 Proofs & eth_call checks without a wallet.",
    );
  }
  selectedProvider = provider;
  const accounts = (await provider.request({ method: "eth_requestAccounts" })) as string[];
  const first = accounts?.[0];
  if (!first || !isAddress(first)) {
    throw new Error("Wallet returned no account.");
  }
  const chainHex = (await provider.request({ method: "eth_chainId" })) as string;
  const chainId = Number.parseInt(chainHex, 16);
  return {
    address: first,
    chainId,
    isTestnet97: chainId === CHAIN_97_V2.chainId,
  };
}

export async function switchToBscTestnet(): Promise<void> {
  const provider = getActiveEip1193Provider();
  if (!provider) throw new Error("No browser wallet detected.");
  try {
    await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: "0x61" }] });
  } catch (err: unknown) {
    const code = (err as { code?: number })?.code;
    if (code === 4902) {
      await provider.request({
        method: "wallet_addEthereumChain",
        params: [
          {
            chainId: "0x61",
            chainName: "BNB Smart Chain Testnet",
            nativeCurrency: { name: "tBNB", symbol: "tBNB", decimals: 18 },
            rpcUrls: [CHAIN_97_V2.rpcUrl, CHAIN_97_V2.fallbackRpcUrl],
            blockExplorerUrls: [CHAIN_97_V2.explorerUrl],
          },
        ],
      });
    } else {
      throw err;
    }
  }
}

export async function sendTestnetTx(
  account: Address,
  tx: { to: Address; data: Hex; value?: bigint; gas?: bigint },
): Promise<Hex> {
  const provider = getActiveEip1193Provider();
  if (!provider) throw new Error("No EIP-1193 wallet available.");
  const chainHex = (await provider.request({ method: "eth_chainId" })) as string;
  const activeChainId = Number.parseInt(chainHex, 16);
  if (activeChainId !== CHAIN_97_V2.chainId) {
    throw new Error(`Refused to send tx on chain ${activeChainId}. Switch wallet to BSC Testnet (chain 97) first.`);
  }
  const wc = createWalletClient({ account, chain: bscTestnet, transport: custom(provider) });
  return wc.sendTransaction({
    account,
    to: tx.to,
    data: tx.data,
    value: tx.value ?? 0n,
    ...(tx.gas !== undefined ? { gas: tx.gas } : {}),
  });
}
