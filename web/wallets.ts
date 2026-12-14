import { createContext, use } from "react";
import { present } from "../src/present.ts";
import type { StepState } from "./ui.tsx";
import type { Wallet } from "./wallet.ts";

export interface Wallets {
  readonly wallet: Wallet | undefined;
  readonly connecting: StepState;
  readonly connect: () => void;
  readonly disconnect: () => Promise<void>;
}

export const WalletContext = createContext<Wallets | undefined>(undefined);

export const useWallet = (): Wallets => present(use(WalletContext), "a WalletProvider around the page");
