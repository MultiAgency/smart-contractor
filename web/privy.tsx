import { type ConnectedWallet, PrivyProvider, useConnectWallet, useLogin, usePrivy, useWallets } from "@privy-io/react-auth";
import { type ReactNode, useMemo, useState } from "react";
import { defineChain } from "viem";
import { config } from "./config.ts";
import type { StepState } from "./ui.tsx";
import type { Wallet } from "./wallet.ts";
import { WalletContext } from "./wallets.ts";

const chain = defineChain({
  id: config.chain.id,
  name: config.chain.name,
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: [config.chain.rpc] } },
  blockExplorers: { default: { name: "Explorer", url: config.chain.explorer } },
  testnet: config.chain.testnet,
});

const walletOf = (connected: ConnectedWallet): Wallet => ({
  account: connected.address.toLowerCase(),
  provider: { request: async ({ method, params }) => (await connected.getEthereumProvider()).request({ method, params: params && [...params] }) as unknown },
});

const signInFailed = (error: string): StepState =>
  error === "exited_auth_flow" ? { kind: "ready" } : { kind: "failed", error: `The wallet sign-in failed: ${error}`, transactions: [] };

function Connected({ children }: { readonly children: ReactNode }) {
  const { ready, authenticated, user, logout } = usePrivy();
  const { wallets } = useWallets();
  const [connecting, setConnecting] = useState<StepState>({ kind: "ready" });
  const { login } = useLogin({ onError: (error) => setConnecting(signInFailed(error)) });
  const { connectWallet } = useConnectWallet({ onError: (error) => setConnecting(signInFailed(error)) });
  const primary = user?.wallet?.address.toLowerCase();
  const chosen = authenticated ? wallets.find((connected) => connected.address.toLowerCase() === primary) : undefined;
  const wallet = useMemo(() => chosen && walletOf(chosen), [chosen]);
  const connect = () => {
    setConnecting({ kind: "busy", doing: "Sign in to your wallet" });
    if (authenticated) connectWallet();
    else login();
  };
  const state: StepState = wallet !== undefined ? { kind: "done", transactions: [] } : ready ? connecting : { kind: "busy", doing: "Loading your wallet" };
  const disconnect = async () => {
    await logout();
    setConnecting({ kind: "ready" });
  };
  return <WalletContext value={{ wallet, connecting: state, connect, disconnect }}>{children}</WalletContext>;
}

// spec/index.md, "Story: Pay the retainer"
export default function PrivyWallets({ children }: { readonly children: ReactNode }) {
  return (
    <PrivyProvider
      appId={config.privyAppId}
      config={{
        loginMethods: ["github", "wallet"],
        embeddedWallets: { ethereum: { createOnLogin: "users-without-wallets" } },
        defaultChain: chain,
        supportedChains: [chain],
      }}
    >
      <Connected>{children}</Connected>
    </PrivyProvider>
  );
}
