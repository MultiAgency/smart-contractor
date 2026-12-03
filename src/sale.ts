import type { Context } from "hono";
import { credited } from "./chain.ts";
import { deliveries, type PaymentIdentity } from "./deliveries.ts";
import { record, type Entry, type Sold } from "./ledger.ts";
import { collect, identify, offered, payerOf, type Held, type Network } from "./paywall.ts";

type Request = Context<{ Bindings: Env }>;

/** A payment the Secretary has collected. */
export interface Collected {
  identity?: PaymentIdentity;
  transaction: string;
  asset: string;
  amount: string;
  payer?: string;
}

/**
 * What a collected payment buys: the response it keeps for good, and what the books say was sold. Called again if the
 * same payment is collected by two requests at once, so it must be idempotent; only one response is kept.
 */
export type Fulfil = (collected: Collected) => Promise<{ body: object; sold: Sold }>;

/** Writes an entry to the ledger after the response, so the buyer never waits for it. */
export function books(c: Request, entry: Entry): void {
  c.executionCtx.waitUntil(record(c.env, entry).catch((error: unknown) => console.error("ledger", entry.kind, error)));
}

/** Hands over what a collected payment bought: the first time, what `fulfil` gives now, which is then booked. */
async function deliver(c: Request, collected: Collected, fulfil: Fulfil, headers: Record<string, string> = {}) {
  const { identity, transaction, payer, asset, amount } = collected;
  const { body, sold } = await fulfil(collected);
  const kept = identity
    ? await deliveries(c.env).complete(identity, JSON.stringify(body))
    : { response: JSON.stringify(body), first: true };
  if (kept.first) books(c, { kind: "sale", payer, asset, amount, transaction, ...sold });
  return c.json(JSON.parse(kept.response), 200, headers);
}

/**
 * For a request carrying a payment seen before: what it bought, or, if its collection was left in doubt, what the
 * chain says. Undefined when the payment is new, or the chain has no record of it yet.
 */
export async function redeliver(c: Request, fulfil: Fulfil): Promise<Response | undefined> {
  const presented = offered(c);
  const identity = presented && (await identify(presented));
  if (!presented || !identity) return undefined;
  const journal = deliveries(c.env);
  const seen = await journal.find(identity);
  if (seen?.response) return c.json(JSON.parse(seen.response));
  if (!seen) return undefined;
  const { payTo, asset, amount } = presented.accepted;
  const paid = await credited(c.env.NETWORK as Network, identity.transaction, { payTo, asset, amount }, 1);
  if (paid) return deliver(c, { identity, transaction: identity.transaction, asset, amount, payer: payerOf(presented, asset) }, fulfil);
  if (paid === false) await journal.forget(identity);
  return undefined;
}

/**
 * Collects a held payment and delivers what it bought. A collection that fails is settled by the chain when it may
 * have gone through anyway; a payment is never charged twice, and never charged without delivery.
 */
export async function charge(c: Request, payment: Held, fulfil: Fulfil): Promise<Response> {
  const journal = deliveries(c.env);
  const { identity, requirements, payer } = payment;
  const { asset, amount } = requirements;
  if (identity) await journal.begin(identity);
  const settled = await collect(c.env, payment).catch((error: unknown) => {
    console.error("settle", error);
    return undefined;
  });
  if (settled?.success) {
    const collected = { identity, transaction: settled.transaction, asset, amount, payer: settled.payer ?? payer };
    return deliver(c, collected, fulfil, settled.headers);
  }

  // A refused payment can still have gone through when its collection was cut off, or when the same transaction was
  // already submitted (Hedera then answers DUPLICATE_TRANSACTION): the chain decides.
  const inDoubt = !settled || /DUPLICATE_TRANSACTION/.test(settled.errorMessage ?? "");
  if (identity && inDoubt) {
    const paid = await credited(c.env.NETWORK as Network, identity.transaction, requirements, 6);
    if (paid) return deliver(c, { identity, transaction: identity.transaction, asset, amount, payer }, fulfil);
    if (paid === undefined) {
      const message = "The payment may still go through. Retry with the same payment: it is never charged twice.";
      return c.json({ error: "payment_unconfirmed", message }, 503);
    }
  }
  if (identity) await journal.forget(identity);
  if (!settled) return c.json({ error: "facilitator_unavailable", message: "The payment could not be collected." }, 502);
  const error = { error: settled.errorReason, message: settled.errorMessage ?? "The payment could not be collected." };
  return c.json(error, settled.response.status as 402, settled.headers);
}
