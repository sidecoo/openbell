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
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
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
  mode: "injected" | "guest";
}

const GUEST_STORAGE_KEY = "openbell-ephemeral-testnet-pk-v5";

let selectedProvider: Eip1193Provider | null = null;
let activeGuestAccount: PrivateKeyAccount | null = null;

function getTestnetTransport(rpcUrl?: string) {
  return rpcUrl
    ? http(rpcUrl, { timeout: 15_000, retryCount: 2 })
    : fallback([
        http(CHAIN_97_V2.rpcUrl, { timeout: 15_000, retryCount: 1 }),
        http(CHAIN_97_V2.fallbackRpcUrl, { timeout: 15_000, retryCount: 1 }),
      ]);
}

export function getActiveEip1193Provider(): Eip1193Provider | null {
  if (activeGuestAccount) return null;
  if (selectedProvider) return selectedProvider;
  if (typeof window !== "undefined" && window.ethereum) return window.ethereum;
  return null;
}

export function getPublicTestnetClient(rpcUrl?: string) {
  return createPublicClient({
    chain: bscTestnet,
    transport: getTestnetTransport(rpcUrl),
  });
}

export function getActiveWalletClient(account: Address): WalletClient {
  if (activeGuestAccount && activeGuestAccount.address.toLowerCase() === account.toLowerCase()) {
    return createWalletClient({
      account: activeGuestAccount,
      chain: bscTestnet,
      transport: getTestnetTransport(),
    });
  }
  const provider = getActiveEip1193Provider();
  if (!provider) throw new Error("No EIP-1193 browser wallet available.");
  return createWalletClient({
    account,
    chain: bscTestnet,
    transport: custom(provider),
  });
}

export function createOrRestoreGuestWallet(): WalletSession {
  let pk: Hex | null = null;
  if (typeof window !== "undefined") {
    try {
      const saved = window.sessionStorage.getItem(GUEST_STORAGE_KEY);
      if (saved && /^0x[0-9a-fA-F]{64}$/.test(saved)) {
        pk = saved as Hex;
      }
    } catch {
      // sessionStorage may be disabled in strict private contexts
    }
  }
  if (!pk) {
    pk = generatePrivateKey();
    if (typeof window !== "undefined") {
      try {
        window.sessionStorage.setItem(GUEST_STORAGE_KEY, pk);
      } catch {
        // Memory-only fallback
      }
    }
  }
  activeGuestAccount = privateKeyToAccount(pk);
  selectedProvider = null;
  return {
    address: activeGuestAccount.address,
    chainId: CHAIN_97_V2.chainId,
    isTestnet97: true,
    mode: "guest",
  };
}

export function resetGuestWallet(): WalletSession {
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.removeItem(GUEST_STORAGE_KEY);
    } catch {
      // Ignore
    }
  }
  activeGuestAccount = null;
  return createOrRestoreGuestWallet();
}

export function clearGuestWallet(): void {
  activeGuestAccount = null;
}

export async function connectInjectedWallet(): Promise<WalletSession> {
  activeGuestAccount = null;
  const provider = getActiveEip1193Provider();
  if (!provider) {
    throw new Error(
      "No browser wallet detected. Click 'No MetaMask? Try Live with Ephemeral Testnet Wallet' for a zero-extension Chain-97 round, or install MetaMask / Rabby.",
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
    mode: "injected",
  };
}

export async function switchToBscTestnet(): Promise<void> {
  if (activeGuestAccount) return;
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
  if (activeGuestAccount && activeGuestAccount.address.toLowerCase() === account.toLowerCase()) {
    const wc = createWalletClient({
      account: activeGuestAccount,
      chain: bscTestnet,
      transport: getTestnetTransport(),
    });
    return wc.sendTransaction({
      account: activeGuestAccount,
      to: tx.to,
      data: tx.data,
      value: tx.value ?? 0n,
      ...(tx.gas !== undefined ? { gas: tx.gas } : {}),
    });
  }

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
