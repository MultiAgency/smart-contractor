// What the scripts share with the Worker: its vars from wrangler.jsonc, and a client acting as the Secretary.
import { Client, PrivateKey } from "@hiero-ledger/sdk";
import { unstable_readConfig } from "wrangler";

export const vars = unstable_readConfig({ config: new URL("../wrangler.jsonc", import.meta.url).pathname }).vars as Record<string, string>;

export const network = vars.NETWORK as "hedera:testnet" | "hedera:mainnet";

export function secretary(): Client {
  const key = process.env.SECRETARY_KEY;
  if (!key) throw new Error("SECRETARY_KEY is missing from .dev.vars");
  const client = network === "hedera:mainnet" ? Client.forMainnet() : Client.forTestnet();
  return client.setOperator(vars.SECRETARY_ACCOUNT, PrivateKey.fromStringECDSA(key));
}
