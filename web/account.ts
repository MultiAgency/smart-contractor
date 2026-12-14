import { createContext, use } from "react";
import type { StepState } from "./ui.tsx";
import type { Repository } from "./contractor.ts";
import type { Wallet } from "./wallet.ts";

export interface Account {
  readonly repository: string;
  readonly setRepository: (value: string) => void;
  readonly repo: Repository | undefined;
  readonly wallet: Wallet | undefined;
  readonly connecting: StepState;
  readonly connect: () => void;
  readonly disconnect: () => Promise<void>;
}

export const AccountContext = createContext<Account | undefined>(undefined);

export const useAccount = () => {
  const account = use(AccountContext);
  if (account === undefined) throw new Error("useAccount outside the app");
  return account;
};
