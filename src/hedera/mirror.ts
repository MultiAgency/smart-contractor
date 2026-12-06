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

/** An event a contract emitted in a transaction: the contract, its topics and its data, as 0x-prefixed hex. */
export interface ContractLog {
  readonly contract_id: string;
  readonly topics: readonly string[];
  readonly data: string;
}

/** What a transaction that called a contract did: its result, and the events emitted on the way. */
export interface ContractResult {
  readonly result: string;
  readonly logs: readonly ContractLog[];
}

/** An account's own public key, as hex: one Ed25519 or ECDSA (secp256k1) key. */
export interface AccountKey {
  readonly type: "ED25519" | "ECDSA_SECP256K1";
  readonly key: string;
}

export const ACCOUNT = /^\d+\.\d+\.\d+$/;

/** A Hedera transaction id: the paying account, `@`, and when it was valid from, in seconds and nanoseconds. */
export const TRANSACTION_ID = /^(\d+\.\d+\.\d+)@(\d+)\.(\d{1,9})$/;

/** The mirror node's form of a transaction id: `0.0.1@1700000000.5` becomes `0.0.1-1700000000-000000005`. */
const mirrorTransactionId = (transaction: string): string => {
  const match = TRANSACTION_ID.exec(transaction);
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
    /** The account's key where it is one Ed25519 or ECDSA key; undefined for an account Hedera does not know, or one held by a key list or a contract. */
    async accountKey(account: string): Promise<AccountKey | undefined> {
      if (!ACCOUNT.test(account)) return undefined;
      const key = (await ask<{ key?: { _type?: string; key?: string } | null }>(`/accounts/${account}`))?.key;
      const type = key?._type;
      if ((type !== "ED25519" && type !== "ECDSA_SECP256K1") || typeof key?.key !== "string" || !/^[0-9a-f]+$/i.test(key.key)) return undefined;
      return { type, key: key.key };
    },
    /** The EVM address a contract sees as the account when it calls: its alias where it has one, else its long-zero address; undefined for an account Hedera does not know. */
    async evmAddressOf(account: string): Promise<string | undefined> {
      if (!ACCOUNT.test(account)) return undefined;
      const found = (await ask<{ evm_address?: string | null }>(`/accounts/${account}`))?.evm_address;
      return typeof found === "string" && /^0x[0-9a-f]{40}$/i.test(found) ? found.toLowerCase() : undefined;
    },
    /** The account's HBAR balance, in tinybars; undefined for an account Hedera does not know. */
    async tinybars(account: string): Promise<number | undefined> {
      if (!ACCOUNT.test(account)) return undefined;
      const balance = (await ask<{ balance?: { balance?: number } }>(`/accounts/${account}`))?.balance?.balance;
      return typeof balance === "number" ? balance : undefined;
    },
    /** What is left of the allowance of `token` that `owner` granted `spender`, in the token's smallest unit: zero where none was granted. */
    async allowance(owner: string, spender: string, token: string): Promise<bigint> {
      const found = await ask<{ allowances?: readonly { amount?: number | string }[] }>(`/accounts/${owner}/allowances/tokens?spender.id=${spender}&token.id=${token}`);
      return BigInt(found?.allowances?.[0]?.amount ?? 0);
    },
    /** What a transaction credited once it reached consensus, `failed` if it ran and failed, or undefined while the mirror node lacks it. */
    async credits(transaction: string): Promise<readonly Credit[] | "failed" | undefined> {
      const reply = await ask<{ transactions?: readonly MirrorTransaction[] }>(`/transactions/${mirrorTransactionId(transaction)}`);
      const parent = reply?.transactions?.find((t) => t.nonce === 0 && !t.scheduled);
      if (parent === undefined) return undefined;
      if (parent.result !== "SUCCESS") return "failed";
      return (parent.token_transfers ?? []).map((t) => ({ token: t.token_id, account: t.account, amount: BigInt(t.amount) }));
    },
    /** What a transaction did to the contracts it called, or undefined while the mirror node lacks it. */
    /** What a contract's view answers, as 0x-prefixed hex: `data` called on the EVM address `to` at the latest block. */
    async view(to: string, data: string): Promise<string> {
      const response = await fetch(`${base}/api/v1/contracts/call`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ to, data, block: "latest" }) });
      if (!response.ok) throw new Error(`mirror node: HTTP ${response.status} for a call to ${to}`);
      return ((await response.json()) as { result: string }).result;
    },
    async contractResult(transaction: string): Promise<ContractResult | undefined> {
      return ask<ContractResult>(`/contracts/results/${mirrorTransactionId(transaction)}`);
    },
    /** The Hedera account at an EVM address, or undefined where none is. */
    async accountAt(address: string): Promise<string | undefined> {
      return (await ask<{ account?: string }>(`/accounts/${address}`))?.account;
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
