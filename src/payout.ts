import { Hbar, ReceiptStatusError, Status, StatusError, Transaction, TransactionId, TransferTransaction } from "@hiero-ledger/sdk";
import { secretary, type Secretary } from "./account.ts";
import { caughtUp, credited } from "./chain.ts";
import type { Network } from "./paywall.ts";

/** Money the Secretary sends: `amount` of `asset` ("0.0.0" for HBAR) in its smallest unit, to account `to`. */
export interface Payout {
  to: string;
  asset: string;
  amount: string;
  /** Shown on HashScan, up to 100 bytes: what the payout is for. */
  memo?: string;
}

/**
 * A payout signed and not yet known to have run. Keep it before sending it: sending it again can never pay twice,
 * because Hedera runs a transaction id at most once.
 */
export interface Signed extends Payout {
  transaction: string;
  /** The signed transaction, base64. */
  bytes: string;
  /** When the transaction can no longer reach consensus, in ms since the epoch. */
  expires: number;
}

/** Paid: the transfer ran. Failed: it never will. Pending: not known yet; send the same payout again. */
export type Outcome = "paid" | "failed" | "pending";

/** How long a signed payout can be sent for: Hedera's limit. */
const VALID_SECONDS = 180;

/** Signs a payout from the Secretary's account, under a transaction id fixed from now on. */
export async function sign(env: Secretary, payout: Payout): Promise<Signed> {
  const { to, asset, amount, memo } = payout;
  if (!/^[1-9]\d*$/.test(amount)) throw new Error(`a payout's amount is a positive whole number of units, not ${amount}`);
  const from = env.SECRETARY_ACCOUNT;
  const transfer =
    asset === "0.0.0"
      ? new TransferTransaction().addHbarTransfer(from, Hbar.fromTinybars(`-${amount}`)).addHbarTransfer(to, Hbar.fromTinybars(amount))
      : new TransferTransaction().addTokenTransfer(asset, from, -BigInt(amount)).addTokenTransfer(asset, to, BigInt(amount));
  const id = TransactionId.generate(from);
  const client = secretary(env);
  try {
    transfer.setTransactionId(id).setTransactionValidDuration(VALID_SECONDS);
    if (memo) transfer.setTransactionMemo(memo);
    await transfer.freezeWith(client).signWithOperator(client);
  } finally {
    client.close();
  }
  return {
    ...payout,
    transaction: id.toString(),
    bytes: Buffer.from(transfer.toBytes()).toString("base64"),
    expires: id.validStart!.toDate().getTime() + VALID_SECONDS * 1000,
  };
}

/**
 * Sends a signed payout, or, once it has expired, only finds out what became of it. Safe to call any number of times;
 * when it says pending, call it again later.
 */
export async function send(env: Secretary, payout: Signed): Promise<Outcome> {
  if (Date.now() < payout.expires) {
    const client = secretary(env);
    try {
      const submitted = await Transaction.fromBytes(Buffer.from(payout.bytes, "base64")).execute(client);
      await submitted.getReceipt(client);
      return "paid";
    } catch (error) {
      // A receipt is the network's verdict, except that a duplicate's says nothing of the first submission.
      const duplicate = error instanceof StatusError && error.status === Status.DuplicateTransaction;
      if (error instanceof ReceiptStatusError && !duplicate) return "failed";
      if (!duplicate) console.error("payout", payout.transaction, error);
    } finally {
      client.close();
    }
  }
  return settled(env, payout);
}

/** What the mirror node says became of a payout that was sent, or may have been. */
async function settled(env: Secretary, payout: Signed): Promise<Outcome> {
  const { to: payTo, asset, amount } = payout;
  const network = env.NETWORK as Network;
  const paid = await credited(network, payout.transaction, { payTo, asset, amount }, 6);
  if (paid !== undefined) return paid ? "paid" : "failed";
  // Absent from the mirror node is proof it never ran only once the node has published past the payout's expiry.
  return Date.now() > payout.expires && (await caughtUp(network, payout.expires)) ? "failed" : "pending";
}
