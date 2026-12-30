import { DurableObject } from "cloudflare:workers";
import { Transaction, Wallet } from "ethers";
import type { Call, Outcome, Sender, Shown, Signed } from "../src/chain/lane.ts";
import { type Log, type Rpc, rpc } from "../src/chain/rpc.ts";
import { onChain } from "./storage.ts";
import { present } from "../src/present.ts";

export interface SenderEnv {
  readonly CHAIN: string;
  readonly CHAIN_RPC: string;
  readonly OPERATOR_KEY?: string;
}

export const VALID_MS = 180_000;
const UNSENT_MS = 10_000;
const CANCEL_GAS = 21_000n;
const BUMP_NUMERATOR = 9n;
const BUMP_DENOMINATOR = 8n;
const RECENT = 20;

interface Row extends Record<string, SqlStorageValue> {
  readonly nonce: number;
  readonly hash: string;
  readonly raw: string;
  readonly signed_ms: number;
  readonly broadcast: number;
  readonly cancel_raw: string | null;
  readonly cancel_fee: string | null;
  readonly cancel_ms: number | null;
  readonly cancels: string;
  readonly cost: string | null;
  readonly settles: number;
  readonly shows: string | null;
}

const shown = (logs: readonly Log[], expected: string | null): boolean => {
  if (expected === null) return true;
  const { address, topics, data } = JSON.parse(expected) as Shown;
  return logs.some((log) => log.address === address && log.data === data && topics.every((topic, at) => log.topics[at] === topic));
};

// spec/index.md, "Only the Contractor releases the fee of a job whose check passed and which the customer merged, once, before it expires, under a transaction id not used before on the budget"
export class SenderDO extends DurableObject<SenderEnv> implements Sender {
  private readonly chain: Rpc;
  private readonly wallet: Wallet | undefined;
  private chainId: bigint | undefined;

  constructor(ctx: DurableObjectState, env: SenderEnv) {
    super(ctx, env);
    this.chain = rpc(env.CHAIN_RPC);
    this.wallet = env.OPERATOR_KEY ? new Wallet(env.OPERATOR_KEY) : undefined;
    onChain(ctx, env.CHAIN, [
      "CREATE TABLE IF NOT EXISTS lane (nonce INTEGER PRIMARY KEY, hash TEXT NOT NULL UNIQUE, raw TEXT NOT NULL, signed_ms INTEGER NOT NULL, broadcast INTEGER NOT NULL DEFAULT 0, cancel_raw TEXT, cancel_fee TEXT, cancel_ms INTEGER, cancels TEXT NOT NULL DEFAULT '[]', cost TEXT, settles INTEGER NOT NULL DEFAULT 0, shows TEXT)",
    ]);
  }

  private operator(): Wallet {
    if (this.wallet === undefined) throw new Error("the sender has no OPERATOR_KEY");
    return this.wallet;
  }

  address(): string | undefined {
    return this.wallet?.address.toLowerCase();
  }

  private row(hash: string): Row | undefined {
    return this.ctx.storage.sql.exec<Row>("SELECT * FROM lane WHERE hash = ?", hash).toArray()[0];
  }

  private async fees(): Promise<{ readonly maxFeePerGas: bigint; readonly maxPriorityFeePerGas: bigint }> {
    const [{ baseFee }, gasPrice] = await Promise.all([this.chain.block(), this.chain.gasPrice()]);
    const tip = gasPrice > baseFee ? gasPrice - baseFee : 1n;
    return { maxFeePerGas: baseFee * 2n + tip, maxPriorityFeePerGas: tip };
  }

  private async id(): Promise<bigint> {
    if (this.chainId !== undefined) return this.chainId;
    const pinned = /^eip155:(\d+)$/.exec(this.env.CHAIN)?.[1];
    const answered = BigInt(await this.chain.chainId());
    if (pinned === undefined || BigInt(pinned) !== answered) throw new Error(`CHAIN_RPC answers chain ${answered}, not ${this.env.CHAIN}`);
    this.chainId = answered;
    return answered;
  }

  private async armed(at: number): Promise<void> {
    const set = await this.ctx.storage.getAlarm();
    if (set === null || set > at) await this.ctx.storage.setAlarm(at);
  }

  async sign(call: Call): Promise<Signed> {
    const wallet = this.operator();
    return this.ctx.blockConcurrencyWhile(async () => {
      const [mined, chainId, fees] = await Promise.all([this.chain.nonce(wallet.address, "latest"), this.id(), this.fees()]);
      const [last] = this.ctx.storage.sql.exec<{ nonce: number | null }>("SELECT MAX(nonce) AS nonce FROM lane").toArray();
      const nonce = Math.max(mined, (last?.nonce ?? -1) + 1);
      const raw = await wallet.signTransaction({ type: 2, chainId, nonce, to: call.to, data: call.data, gasLimit: BigInt(call.gas), value: 0n, ...fees });
      const hash = present(Transaction.from(raw).hash, "the signed transaction's hash").toLowerCase();
      this.ctx.storage.sql.exec(
        "INSERT INTO lane (nonce, hash, raw, signed_ms, settles, shows) VALUES (?, ?, ?, ?, ?, ?)",
        nonce,
        hash,
        raw,
        Date.now(),
        call.settles === true ? 1 : 0,
        call.shows === undefined ? null : JSON.stringify(call.shows),
      );
      await this.armed(Date.now() + UNSENT_MS);
      return { transaction: hash, nonce };
    });
  }

  async send(transaction: string): Promise<Outcome> {
    const row = this.row(transaction);
    if (row === undefined) return "failed";
    this.ctx.storage.sql.exec("UPDATE lane SET broadcast = 1 WHERE nonce = ?", row.nonce);
    const receipt = await (row.settles === 1 ? this.chain.settled(row.hash) : this.chain.receipt(row.hash));
    if (receipt !== undefined) {
      this.ctx.storage.sql.exec("UPDATE lane SET cost = ? WHERE nonce = ?", receipt.cost.toString(), row.nonce);
      return receipt.succeeded && shown(receipt.logs, row.shows) ? "done" : "reverted";
    }
    const mined = await this.chain.nonce(this.operator().address, "latest");
    if (mined > row.nonce) return (await this.cancelled(row)) ? "failed" : "pending";
    if (row.cancel_raw !== null || Date.now() >= row.signed_ms + VALID_MS) return "pending";
    for (const each of this.ctx.storage.sql.exec<Row>("SELECT * FROM lane WHERE nonce >= ? AND nonce <= ? AND broadcast = 1 ORDER BY nonce", mined, row.nonce).toArray()) {
      await this.chain.broadcast(each.cancel_raw ?? each.raw);
    }
    return "pending";
  }

  costliest(): bigint {
    const recent = this.ctx.storage.sql.exec<{ cost: string }>("SELECT cost FROM lane WHERE cost IS NOT NULL ORDER BY nonce DESC LIMIT ?", RECENT).toArray();
    return recent.reduce((most, { cost }) => (BigInt(cost) > most ? BigInt(cost) : most), 0n);
  }

  private async cancelled(row: Row): Promise<boolean> {
    for (const cancel of JSON.parse(row.cancels) as string[]) if ((await this.chain.settled(cancel)) !== undefined) return true;
    return false;
  }

  override async alarm(): Promise<void> {
    const wallet = this.operator();
    const mined = await this.chain.nonce(wallet.address, "latest");
    const open = this.ctx.storage.sql.exec<Row>("SELECT * FROM lane WHERE nonce >= ? ORDER BY nonce", mined).toArray();
    const now = Date.now();
    for (const row of open) {
      if (row.cancel_raw === null && now < row.signed_ms + (row.broadcast === 1 ? VALID_MS : UNSENT_MS)) continue;
      if (row.cancel_raw !== null && row.cancel_ms !== null && now < row.cancel_ms + VALID_MS) {
        await this.chain.broadcast(row.cancel_raw);
        continue;
      }
      if (row.broadcast === 1 && (await this.chain.receipt(row.hash)) !== undefined) continue;
      await this.cancel(wallet, row);
    }
    const [due] = this.ctx.storage.sql
      .exec<{ next: number | null }>("SELECT MIN(CASE WHEN broadcast = 0 AND cancel_raw IS NULL THEN signed_ms + ? ELSE ? END) AS next FROM lane WHERE nonce >= ?", UNSENT_MS, now + VALID_MS / 6, mined)
      .toArray();
    if (due !== undefined && due.next !== null) await this.armed(due.next);
  }

  private async cancel(wallet: Wallet, row: Row): Promise<void> {
    const current = await this.fees();
    const before = row.cancel_fee === null ? Transaction.from(row.raw) : Transaction.from(present(row.cancel_raw, "the cancelling transaction"));
    const bump = (paid: bigint | null, now: bigint) => {
      const raised = ((paid ?? 0n) * BUMP_NUMERATOR) / BUMP_DENOMINATOR + 1n;
      return raised > now ? raised : now;
    };
    const maxPriorityFeePerGas = bump(before.maxPriorityFeePerGas, current.maxPriorityFeePerGas);
    const maxFeePerGas = bump(before.maxFeePerGas, current.maxFeePerGas + maxPriorityFeePerGas);
    const raw = await wallet.signTransaction({ type: 2, chainId: await this.id(), nonce: row.nonce, to: wallet.address, data: "0x", value: 0n, gasLimit: CANCEL_GAS, maxFeePerGas, maxPriorityFeePerGas });
    const hash = present(Transaction.from(raw).hash, "the signed transaction's hash").toLowerCase();
    this.ctx.storage.sql.exec("UPDATE lane SET cancel_raw = ?, cancel_fee = ?, cancel_ms = ?, cancels = json_insert(cancels, '$[#]', ?) WHERE nonce = ?", raw, maxFeePerGas.toString(), Date.now(), hash, row.nonce);
    await this.chain.broadcast(raw);
  }
}
