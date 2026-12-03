import { DurableObject } from "cloudflare:workers";

/**
 * How many verified answers each paying account gets free. Below the cost of creating a Hedera account on mainnet,
 * so making accounts to collect free calls costs more than the calls are worth.
 */
export const FREE_CALLS = 10;

/** Each buyer's free calls, counted in one place so that concurrent calls cannot share the last one. */
export class Trials extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS used (payer TEXT PRIMARY KEY, calls INTEGER NOT NULL)");
  }

  /** Takes one of the payer's free calls: how many are left after it, or null when they are gone. */
  claim(payer: string): number | null {
    const [row] = this.ctx.storage.sql
      .exec<{ calls: number }>(
        "INSERT INTO used (payer, calls) VALUES (?, 1) ON CONFLICT (payer) DO UPDATE SET calls = calls + 1 WHERE calls < ? RETURNING calls",
        payer,
        FREE_CALLS,
      )
      .toArray();
    return row ? FREE_CALLS - row.calls : null;
  }
}

/** The single counter, for every buyer. */
export function trials(env: Env): DurableObjectStub<Trials> {
  return env.TRIALS.get(env.TRIALS.idFromName("trials"));
}
