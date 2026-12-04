// spec/index.md, "Only the Contractor releases the fee of a job whose check passed and which the customer merged, once, before it expires, under a transaction id not used before on the budget"

/** A token transfer the mirror node says a transaction made: `amount` of `token` to `account`, in its smallest unit. */
export interface Credit {
  readonly token: string;
  readonly account: string;
  readonly amount: bigint;
}

interface MirrorTransaction {
  readonly nonce: number;
  readonly scheduled: boolean;
  readonly result: string;
  readonly token_transfers?: readonly { readonly token_id: string; readonly account: string; readonly amount: number }[];
}

const ACCOUNT = /^\d+\.\d+\.\d+$/;

/** The mirror node's form of a transaction id: `0.0.1@1700000000.5` becomes `0.0.1-1700000000-000000005`. */
const mirrorTransactionId = (transaction: string): string => {
  const match = /^(\d+\.\d+\.\d+)@(\d+)\.(\d{1,9})$/.exec(transaction);
  if (!match) throw new Error(`not a Hedera transaction id: ${transaction}`);
  return `${match[1]}-${match[2]}-${match[3].padStart(9, "0")}`;
};

/** Hedera's mirror node at `base`, read over HTTPS. */
export const mirrorNode = (base: string) => {
  const ask = async <T>(path: string): Promise<T | undefined> => {
    const response = await fetch(`${base}/api/v1${path}`);
    if (response.status === 404) return undefined;
    if (!response.ok) throw new Error(`mirror node: HTTP ${response.status} for ${path}`);
    return (await response.json()) as T;
  };
  return {
    /** Whether `account` is a Hedera account that can receive `token`: it is associated with it, or has an automatic association slot. */
    async canHold(account: string, token: string): Promise<boolean> {
      if (!ACCOUNT.test(account)) return false;
      const held = await ask<{ tokens?: readonly unknown[] }>(`/accounts/${account}/tokens?token.id=${token}`);
      if ((held?.tokens?.length ?? 0) > 0) return true;
      const slots = (await ask<{ max_automatic_token_associations?: number }>(`/accounts/${account}`))?.max_automatic_token_associations ?? 0;
      return slots === -1 || slots > 0;
    },
    /** What a transaction credited once it reached consensus, `failed` if it ran and failed, or undefined while the mirror node lacks it. */
    async credits(transaction: string): Promise<readonly Credit[] | "failed" | undefined> {
      const reply = await ask<{ transactions?: readonly MirrorTransaction[] }>(`/transactions/${mirrorTransactionId(transaction)}`);
      const parent = reply?.transactions?.find((t) => t.nonce === 0 && !t.scheduled);
      if (parent === undefined) return undefined;
      if (parent.result !== "SUCCESS") return "failed";
      return (parent.token_transfers ?? []).map((t) => ({ token: t.token_id, account: t.account, amount: BigInt(t.amount) }));
    },
    /** Whether the mirror node has published everything that reached consensus up to `time`, in ms since the epoch. */
    async caughtUp(time: number): Promise<boolean> {
      const last = (await ask<{ blocks?: readonly { timestamp: { to: string } }[] }>("/blocks?order=desc&limit=1"))?.blocks?.[0];
      return last !== undefined && Number(last.timestamp.to) * 1000 > time;
    },
  };
};

export const toBase64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString("base64");
export const fromBase64 = (text: string): Uint8Array => Buffer.from(text, "base64");
