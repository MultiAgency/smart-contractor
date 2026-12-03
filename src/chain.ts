import { mirrorNodeUrlForNetwork } from "@x402/hedera";
import type { Network } from "./paywall.ts";

/** The mirror node's form of a transaction id: `0.0.1@1700000000.5` becomes `0.0.1-1700000000-000000005`. */
export function mirrorTransactionId(transaction: string): string {
  const match = /^(\d+\.\d+\.\d+)@(\d+)\.(\d{1,9})$/.exec(transaction);
  if (!match) throw new Error(`not a Hedera transaction id: ${transaction}`);
  return `${match[1]}-${match[2]}-${match[3].padStart(9, "0")}`;
}

interface MirrorTransaction {
  nonce: number;
  scheduled: boolean;
  result: string;
  transfers?: { account: string; amount: number }[];
  token_transfers?: { token_id: string; account: string; amount: number }[];
}

/** Waits between mirror-node lookups: it publishes a transaction a few seconds after consensus. */
const MIRROR_DELAY_MS = 1_500;

/**
 * Whether a transaction reached consensus and credited `payTo` with at least `amount` of `asset` ("0.0.0" for HBAR):
 * true or false once the mirror node has it, undefined if it has not appeared after `attempts` lookups.
 */
export async function credited(
  network: Network,
  transaction: string,
  payment: { payTo: string; asset: string; amount: string },
  attempts: number,
): Promise<boolean | undefined> {
  const url = `${mirrorNodeUrlForNetwork(network)}/api/v1/transactions/${mirrorTransactionId(transaction)}`;
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, MIRROR_DELAY_MS));
    const response = await fetch(url);
    if (response.status === 404) continue;
    if (!response.ok) throw new Error(`mirror node: HTTP ${response.status}`);
    const { transactions } = (await response.json()) as { transactions: MirrorTransaction[] };
    const parent = transactions.find((t) => t.nonce === 0 && !t.scheduled);
    if (!parent) continue;
    if (parent.result !== "SUCCESS") return false;
    const credits =
      payment.asset === "0.0.0"
        ? (parent.transfers ?? []).filter((t) => t.account === payment.payTo)
        : (parent.token_transfers ?? []).filter((t) => t.token_id === payment.asset && t.account === payment.payTo);
    return credits.some((t) => BigInt(t.amount) >= BigInt(payment.amount));
  }
  return undefined;
}

/**
 * Whether the mirror node has published everything that reached consensus up to `time` (ms since the epoch), so that
 * a transaction it lacks from before then never ran.
 */
export async function caughtUp(network: Network, time: number): Promise<boolean> {
  const response = await fetch(`${mirrorNodeUrlForNetwork(network)}/api/v1/blocks?order=desc&limit=1`);
  if (!response.ok) throw new Error(`mirror node: HTTP ${response.status}`);
  const { blocks } = (await response.json()) as { blocks: { timestamp: { to: string } }[] };
  return blocks.length > 0 && Number(blocks[0].timestamp.to) * 1000 > time;
}
