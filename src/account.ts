import { Client, PrivateKey } from "@hiero-ledger/sdk";
import type { Network } from "./paywall.ts";

/** What acting as the Secretary takes: its network, its account and its key. */
export type Secretary = Pick<Env, "NETWORK" | "SECRETARY_ACCOUNT" | "SECRETARY_KEY">;

/** A client that pays for and signs its transactions as the Secretary. Close it when done. */
export function secretary(env: Secretary): Client {
  const client = (env.NETWORK as Network) === "hedera:mainnet" ? Client.forMainnet() : Client.forTestnet();
  return client.setOperator(env.SECRETARY_ACCOUNT, PrivateKey.fromStringECDSA(env.SECRETARY_KEY));
}
