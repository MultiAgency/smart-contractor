// What the scripts share with the Worker: its vars from wrangler.jsonc, and a client acting as the Secretary.
import type { Client } from "@hiero-ledger/sdk";
import { unstable_readConfig } from "wrangler";
import { secretary as client, type Secretary } from "../src/account.ts";

export const vars = unstable_readConfig({ config: new URL("../wrangler.jsonc", import.meta.url).pathname }).vars as Record<string, string>;

export const network = vars.NETWORK as "hedera:testnet" | "hedera:mainnet";

/** The Secretary as the Worker sees it, with its key from .dev.vars. */
function env(): Secretary {
  const key = process.env.SECRETARY_KEY;
  if (!key) throw new Error("SECRETARY_KEY is missing from .dev.vars");
  return { NETWORK: vars.NETWORK, SECRETARY_ACCOUNT: vars.SECRETARY_ACCOUNT, SECRETARY_KEY: key };
}

export function secretary(): Client {
  return client(env());
}
