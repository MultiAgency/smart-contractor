import { createContext, use } from "react";
import type { StepState } from "./ui.tsx";
import { type Repository, signOut } from "./contractor.ts";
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

const CHOSEN = "checkout.repository";

export const chosenRepository = () => sessionStorage.getItem(CHOSEN) ?? localStorage.getItem(CHOSEN) ?? "";

export const rememberRepository = (repository: string) => {
  sessionStorage.setItem(CHOSEN, repository);
  localStorage.setItem(CHOSEN, repository);
};

const forgetRepository = () => {
  sessionStorage.removeItem(CHOSEN);
  localStorage.removeItem(CHOSEN);
};

export async function leave(disconnect: () => Promise<void>) {
  forgetRepository();
  await Promise.all([signOut(), disconnect()]);
  location.reload();
}

export const AccountContext = createContext<Account | undefined>(undefined);

export const useAccount = () => {
  const account = use(AccountContext);
  if (account === undefined) throw new Error("useAccount outside the app");
  return account;
};
