import { DurableObject } from "cloudflare:workers";

/** A payment by the id Hedera will run it under, fixed before submission, and a hash of the bytes the buyer signed. */
export interface PaymentIdentity {
  transaction: string;
  fingerprint: string;
}

/** How long a payment's record is kept: far longer than any buyer retries an answer that never arrived. */
const KEEP_MS = 24 * 60 * 60_000;

/**
 * Every payment the Secretary has answered or tried to collect: written before collecting, and given its answer once
 * collected or released. A buyer who retries with the same payment gets the same answer again, and a payment whose
 * collection was in doubt is settled by asking the chain, never by charging again. Only the exact signed bytes find a
 * record: a transaction id alone is public once it runs.
 */
export class Deliveries extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS payments (transaction_id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, response TEXT, at INTEGER NOT NULL)",
    );
  }

  /** The payment's record: `pending` while its collection is in doubt, the answer once it is delivered. */
  find({ transaction, fingerprint }: PaymentIdentity): { response: string | null } | null {
    const [row] = this.ctx.storage.sql
      .exec<{ response: string | null }>(
        "SELECT response FROM payments WHERE transaction_id = ? AND fingerprint = ?",
        transaction,
        fingerprint,
      )
      .toArray();
    return row ?? null;
  }

  /** Records a payment about to be collected; a payment already recorded keeps its record. */
  begin({ transaction, fingerprint }: PaymentIdentity): void {
    const now = Date.now();
    this.ctx.storage.sql.exec("DELETE FROM payments WHERE at < ?", now - KEEP_MS);
    this.ctx.storage.sql.exec(
      "INSERT INTO payments (transaction_id, fingerprint, response, at) VALUES (?, ?, NULL, ?) ON CONFLICT DO NOTHING",
      transaction,
      fingerprint,
      now,
    );
  }

  /**
   * Gives a payment, collected or released, its answer, unless an earlier request already did. Returns the answer the
   * payment keeps, and whether this call gave it: the one that did books it.
   */
  complete({ transaction, fingerprint }: PaymentIdentity, response: string): { response: string; first: boolean } {
    this.ctx.storage.sql.exec(
      "INSERT INTO payments (transaction_id, fingerprint, response, at) VALUES (?, ?, NULL, ?) ON CONFLICT DO NOTHING",
      transaction,
      fingerprint,
      Date.now(),
    );
    const first = this.ctx.storage.sql.exec(
      "UPDATE payments SET response = ? WHERE transaction_id = ? AND fingerprint = ? AND response IS NULL",
      response,
      transaction,
      fingerprint,
    ).rowsWritten > 0;
    const [row] = this.ctx.storage.sql
      .exec<{ response: string }>(
        "SELECT response FROM payments WHERE transaction_id = ? AND fingerprint = ?",
        transaction,
        fingerprint,
      )
      .toArray();
    if (!row) throw new Error(`payment ${transaction} is recorded with other signed bytes`);
    return { response: row.response, first };
  }

  /** Drops the record of a payment the chain shows was never collected. */
  forget({ transaction, fingerprint }: PaymentIdentity): void {
    this.ctx.storage.sql.exec(
      "DELETE FROM payments WHERE transaction_id = ? AND fingerprint = ? AND response IS NULL",
      transaction,
      fingerprint,
    );
  }
}

/** The single journal, for every payment. */
export function deliveries(env: Env): DurableObjectStub<Deliveries> {
  return env.DELIVERIES.get(env.DELIVERIES.idFromName("deliveries"));
}
