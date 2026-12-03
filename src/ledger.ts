import { Client, PrivateKey, TopicMessageSubmitTransaction } from "@hiero-ledger/sdk";
import type { Network } from "./paywall.ts";

/** A price the sources were asked for. */
interface Quote {
  token: string;
  price: number | null;
  spread: number | null;
  agreeing: string[];
}

/** What a sale sold. A price is null only for a payment whose collection was in doubt and later confirmed. */
export type Sold = { product: "price" } & Quote;

/** One line of the Secretary's public books, on its HCS topic. */
export type Entry =
  | ({ kind: "sale"; payer?: string; asset: string; amount: string; transaction: string } & Sold)
  | ({
      /** A buyer's payment that was held and not collected: the answer was not verified, or was one of the buyer's free calls. */
      kind: "released";
      reason: "unverified" | "free";
      /** The payment's transaction, so an auditor can check on HashScan that it never ran. */
      transaction?: string;
      payer?: string;
      asset: string;
      amount: string;
    } & Quote);

/**
 * Writes an entry to the ledger topic and returns its transaction id. The SDK can fail after the network has accepted
 * the message, so a failure here does not prove that nothing was written.
 */
export async function record(env: Env, entry: Entry): Promise<string> {
  const client = (env.NETWORK as Network) === "hedera:mainnet" ? Client.forMainnet() : Client.forTestnet();
  client.setOperator(env.SECRETARY_ACCOUNT, PrivateKey.fromStringECDSA(env.SECRETARY_KEY));
  try {
    const submitted = await new TopicMessageSubmitTransaction()
      .setTopicId(env.LEDGER_TOPIC)
      .setMessage(JSON.stringify({ at: new Date().toISOString(), ...entry }))
      .execute(client);
    await submitted.getReceipt(client);
    return submitted.transactionId.toString();
  } finally {
    client.close();
  }
}
