import { type ReactNode, Suspense, lazy, use, useState } from "react";
import { config } from "./config.ts";
import type { StepState } from "./ui.tsx";
import { WalletContext } from "./wallets.ts";

const PrivyWallets = lazy(() => import("./privy.tsx"));

function NoWallets({ children }: { readonly children: ReactNode }) {
  const [connecting, setConnecting] = useState<StepState>({ kind: "ready" });
  const connect = () => setConnecting({ kind: "failed", error: "This site was built without a Privy app to connect wallets with (VITE_PRIVY_APP_ID)", transactions: [] });
  return <WalletContext value={{ wallet: undefined, connecting, connect, disconnect: async () => {} }}>{children}</WalletContext>;
}

// spec/index.md, "Story: Pay the retainer"
export function WalletProvider({ children }: { readonly children: ReactNode }) {
  if (use(WalletContext) !== undefined) return children;
  if (config.privyAppId === "") return <NoWallets>{children}</NoWallets>;
  return <Suspense fallback={null}><PrivyWallets>{children}</PrivyWallets></Suspense>;
}
