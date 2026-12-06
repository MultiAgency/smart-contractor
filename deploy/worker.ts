import { DurableObject } from "cloudflare:workers";
import { Cause, Data, Effect, Exit, Layer, ManagedRuntime } from "effect";
import { FetchHttpClient, type HttpClient } from "effect/http";
import { type Budget, type JobKind, claimFee, claimed, claimedKind, enabled, grace, instances, jobAt } from "../gen/index.ts";
import { linkAfter } from "../gen/work.ts";
import { claimIn } from "../src/github/claim.ts";
import { CHALLENGE_MS, challengeText, signedBy } from "../src/hedera/link.ts";
import type { Sent } from "../src/ledger.ts";
import type { Rejected } from "../gen/index.effect.vibe";
import { Budgets, type Kept, type Logs, type NotTheCaller, budgetsIn, reason } from "../src/app.vibe";
import { type EscrowConfig, type Funding, hederaEscrow } from "../src/hedera/escrow.vibe";
import { ACCOUNT, TRANSACTION_ID, mirrorNode } from "../src/hedera/mirror.ts";
import { HEDERA_MAINNET_USDC, HEDERA_TESTNET_USDC, mirrorNodeUrlForNetwork } from "@x402/hedera";
import { type OperatorConfig, hederaOperator } from "../src/hedera/operator.vibe";
import { type Payer, type PayerConfig, type Signed, hederaPayer } from "../src/hedera/payout.vibe";
import { type Logged, type Outbox, type Topic, hederaTopic, publish } from "../src/hedera/topic.vibe";
import { GitHubAccess } from "../src/github/github.vibe";
import { checkPassed, jobsMerged } from "../src/github/merges.vibe";
import { idOn } from "../src/kinds/endpoint.vibe";
import { posted } from "../src/routes.vibe";
import { type Caller, bearer, checker, clock, funder, merger, payer, paymaster } from "../src/sign-in.auth.vibe";
import type { SmartContractorEnv } from "../alchemy.run.ts";
import { SAFE_ID, answer } from "./mcp.ts";
import { type Held, type PaymentIdentity, RETAINER_CENTS, type RetainerEnv, collect, credited, hold, refusedBeforeSubmitting } from "./retainer.ts";
import {
  type Checked,
  type Closed,
  type GitHubEnv,
  MAX_WEBHOOK_BYTES,
  deliveryOf,
  finishSignIn,
  installUrl,
  installationToken,
  sessionUser,
  signInConfigured,
  signedBy as signedByGitHub,
  slugOf,
  startSignIn,
} from "./github.ts";

export { InstallationsDO } from "./installations.ts";
export { MergesDO } from "./merges.ts";

interface BudgetSnapshot {
  readonly id: string;
  readonly budget: Budget;
  readonly log: readonly Sent[];
}

const MAX_BODY_BYTES = 16_384;

const securityHeaders = {
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "strict-origin-when-cross-origin",
};

const jsonHeaders = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  ...securityHeaders,
};

const jsonResponse = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { ...jsonHeaders, ...headers } });

interface Answer {
  readonly status: number;
  readonly body: unknown;
  readonly headers: Record<string, string>;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

type BodyRead =
  | { readonly ok: true; readonly data: unknown }
  | { readonly ok: false; readonly status: 400 | 413; readonly error: string };

type BytesRead =
  | { readonly ok: true; readonly bytes: Uint8Array<ArrayBuffer> }
  | { readonly ok: false; readonly status: 400 | 413; readonly error: string };

const readBounded = async (request: Request, maxBytes: number): Promise<BytesRead> => {
  const contentLength = request.headers.get("content-length");
  if (contentLength !== null) {
    const parsedLength = Number(contentLength);
    if (Number.isFinite(parsedLength) && parsedLength > maxBytes) {
      return { ok: false, status: 413, error: "request body too large" };
    }
  }
  if (!request.body) {
    return { ok: false, status: 400, error: "no request body" };
  }
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return { ok: false, status: 413, error: "request body too large" };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, status: 400, error: "unreadable request body" };
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, bytes: merged };
};

const parseJson = (bytes: Uint8Array<ArrayBuffer>): { readonly ok: true; readonly data: unknown } | undefined => {
  try {
    return { ok: true, data: JSON.parse(new TextDecoder().decode(bytes)) as unknown };
  } catch {
    return undefined;
  }
};

const readJsonBounded = async (request: Request, maxBytes: number): Promise<BodyRead> => {
  const read = await readBounded(request, maxBytes);
  if (!read.ok) return read.status === 413 ? read : { ok: false, status: 400, error: "invalid JSON body" };
  return parseJson(read.bytes) ?? { ok: false, status: 400, error: "invalid JSON body" };
};

class Unreadable extends Data.TaggedError("Unreadable")<{ readonly status: 400 | 413; readonly error: string }> {}

/** What the request's body carries for a step, judged only once the caller may send that step. */
const carried = (read: BodyRead): Effect.Effect<Record<string, unknown>, Unreadable> => {
  if (!read.ok) return Effect.fail(new Unreadable({ status: read.status, error: read.error }));
  if (!isRecord(read.data)) return Effect.fail(new Unreadable({ status: 400, error: "body must be a JSON object with what the step carries" }));
  if ("by" in read.data || "who" in read.data) return Effect.fail(new Unreadable({ status: 400, error: "the sender comes from sign-in, not from the body" }));
  return Effect.succeed(read.data);
};

const FUND_BODY = 'the body names only the escrow transaction that funded the budget: { "transaction": "0.0.1234@1700000000.000000000" }';
const UNCONFIRMED: Answer = {
  status: 503,
  body: { error: "payment_unconfirmed", message: "The payment may still go through. Retry with the same payment: it is never charged twice." },
  headers: {},
};
const FUNDING_UNCONFIRMED = "The mirror node does not have the transaction yet. Retry with the same transaction: it is never counted twice.";

/** The escrow transaction a request to fund names, when its body names that and nothing else. */
const escrowTransaction = (read: BodyRead): string | undefined => {
  if (!read.ok || !isRecord(read.data) || Object.keys(read.data).length !== 1) return undefined;
  const { transaction } = read.data;
  return typeof transaction === "string" && TRANSACTION_ID.test(transaction) ? transaction : undefined;
};

const DAY_LENGTH_MS = /^[1-9][0-9]{0,10}$/;

const dueDays = (budget: Budget): number[] => [
  ...budget.hired
    .map((job) => jobAt(budget, job))
    .filter((job) => job.status === "Committed")
    .flatMap((job) => [job.deadline + 1, job.deadline + grace + 1]),
  ...(budget.status === "Active" ? [budget.periodEnd + 1] : []),
];

const nextDueDay = (budget: Budget): number | undefined => {
  const later = dueDays(budget).filter((day) => day > budget.now);
  return later.length === 0 ? undefined : Math.min(...later);
};

type BudgetEnv = RetainerEnv &
  EscrowConfig &
  OperatorConfig &
  PayerConfig & { readonly HCS_TOPIC?: string; readonly DAY_LENGTH_MS: string; readonly BEARER_TOKENS: string };

const FIRST_RETRY_MS = 1_000;
const LAST_RETRY_MS = 300_000;

/** When work that failed is tried again: after 1 second, then twice as long each time, up to 5 minutes. */
class Backoff {
  private failures = 0;
  private at: number | undefined;

  failed(): void {
    this.failures += 1;
    this.at = Date.now() + Math.min(LAST_RETRY_MS, FIRST_RETRY_MS * 2 ** (this.failures - 1));
  }

  succeeded(): void {
    this.failures = 0;
    this.at = undefined;
  }

  waiting(): boolean {
    return (this.at ?? 0) > Date.now();
  }

  /** When to try again: once the wait ends, or soon, in case the try under way never ends. */
  next(): number {
    return this.at ?? Date.now() + FIRST_RETRY_MS;
  }
}

/** The jobs whose fee MultiAgency pays from its own account and owes now: hired, checked, merged and not yet released. */
const owed = (budget: Budget, who: string): number[] =>
  budget.hired.filter(
    (job) => jobAt(budget, job).kind !== "Build" && enabled(budget, { type: "release", job, tx: "unsent", who }, "Contractor"),
  );

const sha256 = async (text: string): Promise<string> => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
};

/**
 * The Durable Object's SQLite: the log of the one budget it holds, whatever id it is asked by, and the moment its day 0
 * began. The log is also the outbox of the HCS topic: an event is unwritten until `hcs_written` holds its position.
 */
class BudgetStore implements Logs, Outbox {
  constructor(
    private readonly storage: DurableObjectStorage,
    private readonly dayMs: number,
  ) {
    storage.sql.exec("CREATE TABLE IF NOT EXISTS budget_events (seq INTEGER PRIMARY KEY AUTOINCREMENT, event TEXT NOT NULL, by_role TEXT NOT NULL)");
    storage.sql.exec("CREATE TABLE IF NOT EXISTS budget_clock (id INTEGER PRIMARY KEY CHECK (id = 0), origin_ms INTEGER NOT NULL)");
    storage.sql.exec("CREATE TABLE IF NOT EXISTS payments (transaction_id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, answer TEXT)");
    storage.sql.exec("CREATE TABLE IF NOT EXISTS hcs_written (seq INTEGER PRIMARY KEY REFERENCES budget_events (seq), transaction_id TEXT NOT NULL)");
    storage.sql.exec("CREATE TABLE IF NOT EXISTS payouts (job INTEGER PRIMARY KEY, signed TEXT NOT NULL)");
    storage.sql.exec("CREATE TABLE IF NOT EXISTS fundings (transaction_id TEXT PRIMARY KEY, answer TEXT NOT NULL)");
  }

  /** The answer given when the escrow transaction `transaction` funded the budget, if it did. */
  funding(transaction: string): Answer | undefined {
    const [row] = this.storage.sql.exec<{ answer: string }>("SELECT answer FROM fundings WHERE transaction_id = ?", transaction).toArray();
    return row === undefined ? undefined : (JSON.parse(row.answer) as Answer);
  }

  funded(transaction: string, answer: Answer): Answer {
    this.storage.sql.exec("INSERT INTO fundings (transaction_id, answer) VALUES (?, ?)", transaction, JSON.stringify(answer));
    return answer;
  }

  /** Day 0 began at `origin`: the moment the budget's first event was accepted. */
  began(origin: number): void {
    this.storage.sql.exec("UPDATE budget_clock SET origin_ms = ? WHERE id = 0", origin);
  }

  /** The payout signed for a job, kept from before it was first sent until the network says it never ran. */
  payout(job: number): Signed | undefined {
    const [row] = this.storage.sql.exec<{ signed: string }>("SELECT signed FROM payouts WHERE job = ?", job).toArray();
    return row === undefined ? undefined : (JSON.parse(row.signed) as Signed);
  }

  keepPayout(job: number, signed: Signed): void {
    this.storage.sql.exec("INSERT INTO payouts (job, signed) VALUES (?, ?)", job, JSON.stringify(signed));
  }

  dropPayout(job: number): void {
    this.storage.sql.exec("DELETE FROM payouts WHERE job = ?", job);
  }

  private pending(limit: number): Logged[] {
    return this.storage.sql
      .exec<{ seq: number; event: string; by_role: string }>(
        "SELECT seq, event, by_role FROM budget_events WHERE seq NOT IN (SELECT seq FROM hcs_written) ORDER BY seq ASC LIMIT ?",
        limit,
      )
      .toArray()
      .map((row) => ({ seq: row.seq, event: JSON.parse(row.event) as unknown, by: row.by_role }));
  }

  unwritten() {
    return Effect.sync(() => this.pending(-1));
  }

  hasUnwritten(): boolean {
    return this.pending(1).length > 0;
  }

  written(seq: number, transaction: string) {
    return Effect.sync(() => void this.storage.sql.exec("INSERT INTO hcs_written (seq, transaction_id) VALUES (?, ?)", seq, transaction));
  }

  private kept(): Kept[] {
    return this.storage.sql
      .exec<{ event: string; by_role: string }>("SELECT event, by_role FROM budget_events ORDER BY seq ASC")
      .toArray()
      .map((row) => ({ event: JSON.parse(row.event) as unknown, by: row.by_role }));
  }

  read() {
    return Effect.sync(() => this.kept());
  }

  append(_id: string, { event, by }: Sent) {
    return Effect.sync(() =>
      this.storage.transactionSync(() => {
        this.storage.sql.exec("INSERT OR IGNORE INTO budget_clock (id, origin_ms) VALUES (0, ?)", Date.now());
        this.storage.sql.exec("INSERT INTO budget_events (event, by_role) VALUES (?, ?)", JSON.stringify(event), by);
      }),
    );
  }

  every() {
    return Effect.sync(() => [this.kept()]);
  }

  /** When day 0 began: at the budget's first event, or for a log kept before the clock, `now` whole days ago. */
  origin(now: number): number | undefined {
    const [stored] = this.storage.sql.exec<{ origin_ms: number }>("SELECT origin_ms FROM budget_clock WHERE id = 0").toArray();
    if (stored !== undefined) return stored.origin_ms;
    if (this.storage.sql.exec("SELECT 1 FROM budget_events LIMIT 1").toArray().length === 0) return undefined;
    const origin = Date.now() - now * this.dayMs;
    this.storage.sql.exec("INSERT INTO budget_clock (id, origin_ms) VALUES (0, ?)", origin);
    return origin;
  }

  payment({ transaction, fingerprint }: PaymentIdentity): { answer: string | null } | undefined {
    const [row] = this.storage.sql
      .exec<{ fingerprint: string; answer: string | null }>("SELECT fingerprint, answer FROM payments WHERE transaction_id = ?", transaction)
      .toArray();
    if (row === undefined) return undefined;
    if (row.fingerprint !== fingerprint) throw new Error(`payment ${transaction} is recorded with other signed bytes`);
    return { answer: row.answer };
  }

  hold({ transaction, fingerprint }: PaymentIdentity): void {
    this.storage.sql.exec("INSERT INTO payments (transaction_id, fingerprint, answer) VALUES (?, ?, NULL)", transaction, fingerprint);
  }

  release({ transaction }: PaymentIdentity): void {
    this.storage.sql.exec("DELETE FROM payments WHERE transaction_id = ? AND answer IS NULL", transaction);
  }

  settled({ transaction }: PaymentIdentity, answer: Answer): Answer {
    this.storage.sql.exec("UPDATE payments SET answer = ? WHERE transaction_id = ?", JSON.stringify(answer), transaction);
    return answer;
  }
}

/** The key the `Budgets` service knows a Durable Object's own budget by: its log is the only one it keeps. */
const OWN = "";

export class BudgetDO extends DurableObject<BudgetEnv> {
  private readonly dayMs: number;
  private readonly store: BudgetStore;
  private readonly budgets: ManagedRuntime.ManagedRuntime<Budgets, never>;
  private readonly topic: Topic | undefined;
  private readonly payer: Payer | undefined;
  private readonly operator: string | undefined;
  private scheduled = false;
  private writing: Promise<void> | undefined;
  private paying: Promise<void> | undefined;
  private readonly writes = new Backoff();
  private readonly payouts = new Backoff();

  constructor(ctx: DurableObjectState, env: BudgetEnv) {
    super(ctx, env);
    if (!DAY_LENGTH_MS.test(env.DAY_LENGTH_MS)) throw new Error(`DAY_LENGTH_MS is not a whole number of milliseconds: ${env.DAY_LENGTH_MS}`);
    this.dayMs = Number(env.DAY_LENGTH_MS);
    this.store = new BudgetStore(ctx.storage, this.dayMs);
    this.budgets = ManagedRuntime.make(Layer.effect(Budgets, budgetsIn(this.store)));
    const operator = hederaOperator(env);
    this.topic = hederaTopic(env.HCS_TOPIC, operator);
    this.payer = hederaPayer(env, operator);
    this.operator = operator?.account;
  }

  private run<A, E>(effect: Effect.Effect<A, E, Budgets>): Promise<A> {
    return this.budgets.runPromise(effect);
  }

  private current(): Promise<Budget> {
    return this.run(Budgets.use((budgets) => budgets.get(OWN)));
  }

  /** Runs `work` with no other request or alarm of the budget in between, then pays what it owes and writes what it accepted, without waiting for either. */
  private gated<A>(work: () => Promise<A>): Promise<A> {
    return this.ctx.blockConcurrencyWhile(work).finally(() => this.ctx.waitUntil(this.afterwards()));
  }

  /** Pays each fee owed, then writes what the budget accepted, its releases included, to the topic. */
  private afterwards(): Promise<void> {
    return this.pay().then(() => this.write());
  }

  private name(): string {
    const name = this.ctx.id.name;
    if (name === undefined) throw new Error("a budget's Durable Object is reached by its budget's id");
    return name;
  }

  /** Pays the fees owed, one run at a time. */
  private pay(): Promise<void> {
    this.paying ??= this.payOwed().finally(() => {
      this.paying = undefined;
    });
    return this.paying;
  }

  // spec/index.md, "Only the Contractor releases the fee of a job whose check passed and which the customer merged, once, before it expires, under a transaction id not used before on the budget"
  private async payOwed(): Promise<void> {
    const { payer, operator } = this;
    if (payer === undefined || operator === undefined || this.payouts.waiting()) return;
    let unpaid = 0;
    for (const job of owed(await this.ctx.blockConcurrencyWhile(() => this.settle()), operator)) {
      if (!(await this.payJob(payer, operator, job))) unpaid += 1;
    }
    if (unpaid === 0) this.payouts.succeeded();
    else this.payouts.failed();
    await this.ctx.blockConcurrencyWhile(async () => this.schedule(await this.current()));
  }

  /**
   * Pays one owed fee and releases it under the payment's transaction id; false while it is not known to be paid. A
   * payout is kept before it is first sent and only ever sent again, so a fee is never paid twice; it is signed anew
   * only once the network says it never ran. Nothing waits on the network while the budget is held.
   */
  private async payJob(payer: Payer, operator: string, job: number): Promise<boolean> {
    let signed = this.store.payout(job);
    if (signed === undefined) {
      const { kind, agent, fee } = jobAt(await this.current(), job);
      const exit = await Effect.runPromiseExit(payer.sign({ to: agent, cents: fee, memo: `Smart Contractor ${kind} job ${job}` }));
      if (Exit.isFailure(exit)) {
        console.error("payout", job, JSON.stringify(Cause.squash(exit.cause)));
        return false;
      }
      signed = exit.value;
      this.store.keepPayout(job, signed);
    }
    const sent = await Effect.runPromiseExit(payer.send(signed));
    if (Exit.isFailure(sent)) {
      console.error("payout", job, signed.transaction, JSON.stringify(Cause.squash(sent.cause)));
      return false;
    }
    if (sent.value === "failed") this.store.dropPayout(job);
    if (sent.value !== "paid") return false;
    const tx = signed.transaction;
    return this.ctx.blockConcurrencyWhile(async () => {
      await this.settle();
      return this.run(Budgets.use((budgets) => budgets.send(OWN, { type: "release", job, tx, who: operator }, paymaster(operator)))).then(
        () => true,
        (error: unknown) => {
          console.error("paid but not released", job, tx, error);
          return false;
        },
      );
    });
  }

  /** Writes the outbox to the topic, one write at a time. */
  private write(): Promise<void> {
    this.writing ??= this.drain().finally(() => {
      this.writing = undefined;
    });
    return this.writing;
  }

  // spec/index.md, "Story: Trust the money"
  private async drain(): Promise<void> {
    if (this.topic === undefined || !this.store.hasUnwritten() || this.writes.waiting()) return;
    const exit = await Effect.runPromiseExit(publish(await sha256(this.name()), this.store, this.topic));
    if (Exit.isSuccess(exit)) {
      this.writes.succeeded();
    } else {
      console.error("hcs", JSON.stringify(Cause.squash(exit.cause)));
      this.writes.failed();
    }
    await this.schedule(await this.current());
  }

  /** When the budget's next due day begins, if one is ahead. */
  private clockAt(budget: Budget): number | undefined {
    const origin = this.store.origin(budget.now);
    const day = nextDueDay(budget);
    return origin === undefined || day === undefined ? undefined : origin + day * this.dayMs;
  }

  /** When the outbox is next written, while it holds an event. */
  private writeAt(): number | undefined {
    return this.topic === undefined || !this.store.hasUnwritten() ? undefined : this.writes.next();
  }

  /** When the fees owed are next paid, while any is. */
  private payAt(budget: Budget): number | undefined {
    return this.payer === undefined || this.operator === undefined || owed(budget, this.operator).length === 0 ? undefined : this.payouts.next();
  }

  private async snapshot(id: string): Promise<BudgetSnapshot> {
    const { budget, log } = await this.run(Budgets.use((budgets) => Effect.all({ budget: budgets.get(OWN), log: budgets.log(OWN) })));
    const answered: BudgetSnapshot = JSON.parse(JSON.stringify({ id, budget, log }));
    return answered;
  }

  /** The alarm, at the earliest of the next due day, the next payout and the next write to the topic. */
  private async schedule(budget: Budget): Promise<void> {
    if (this.store.origin(budget.now) === undefined) return;
    const due = [this.clockAt(budget), this.payAt(budget), this.writeAt()].filter((at) => at !== undefined);
    if (due.length === 0) await this.ctx.storage.deleteAlarm();
    else await this.ctx.storage.setAlarm(Math.min(...due));
    this.scheduled = true;
  }

  // spec/index.md, "Time passes"
  private async settle(): Promise<Budget> {
    const budget = await this.current();
    const origin = this.store.origin(budget.now);
    const days = origin === undefined ? 0 : Math.floor((Date.now() - origin) / this.dayMs) - budget.now;
    const today = days > 0 ? await this.run(Budgets.use((budgets) => budgets.send(OWN, { type: "tick", days }, clock))) : budget;
    if (!this.scheduled || days > 0) await this.schedule(today);
    return today;
  }

  /** The step at `pathname`, sent through the routes of the spec as `caller`, with what `body` carries. */
  private step(pathname: string, body: Effect.Effect<unknown, Unreadable>, caller: Caller) {
    return this.run(
      posted(pathname, body, caller).pipe(
        Effect.flatMap((budget) => Effect.as(Effect.promise(() => this.schedule(budget)), { status: 200 as const })),
        Effect.catchTags({
          Unreadable: ({ status, error }) => Effect.succeed({ status, error }),
          NotThisSender: ({ path, as }) => Effect.succeed({ status: 403 as const, error: `${path} is sent as ${as}` }),
          NotAnEvent: ({ input }) => Effect.succeed({ status: 400 as const, error: `not what ${isRecord(input) ? String(input.type) : "the step"} carries` }),
          Rejected: (error) => Effect.succeed({ status: 409 as const, error: reason(error) }),
          NoRoute: () => Effect.succeed({ status: 404 as const, error: "not found" }),
        }),
      ),
    );
  }

  async read(id: string): Promise<BudgetSnapshot> {
    return this.gated(async () => {
      await this.settle();
      return this.snapshot(id);
    });
  }

  async post(id: string, pathname: string, authorization: string | null, read: BodyRead): Promise<Answer> {
    const caller = await this.run(bearer(this.env.BEARER_TOKENS, authorization));
    if (caller === undefined) return { status: 401, body: { ok: false, error: "sign in: send Authorization: Bearer <token>" }, headers: {} };
    return this.gated(async () => {
      await this.settle();
      const outcome = await this.step(pathname, carried(read), caller);
      if (outcome.status === 404) return { status: 404, body: { error: outcome.error }, headers: {} };
      if (outcome.status === 200) return { status: 200, body: { ok: true, ...(await this.snapshot(id)) }, headers: {} };
      if (outcome.status === 409) return { status: 409, body: { ok: false, error: outcome.error, ...(await this.snapshot(id)) }, headers: {} };
      return { status: outcome.status, body: { ok: false, error: outcome.error }, headers: {} };
    });
  }

  /** The alarm is the clock's when a due day has begun, and otherwise the payouts' and the outbox's: a retry never moves the clock. */
  override async alarm(): Promise<void> {
    this.scheduled = false;
    await this.ctx.blockConcurrencyWhile(async () => {
      const budget = await this.current();
      if ((this.clockAt(budget) ?? Infinity) <= Date.now()) await this.settle();
      else await this.schedule(budget);
    });
    await this.afterwards();
  }

  async retain(id: string, pathname: string, held: Held): Promise<Answer> {
    return this.gated(async () => {
      const seen = this.store.payment(held.identity);
      if (seen?.answer) return JSON.parse(seen.answer) as Answer;
      const budget = await this.settle();
      if (!enabled(budget, { type: "retain", amount: RETAINER_CENTS, who: held.payer }, "Customer")) {
        const error = `retain is not allowed for this ${budget.status} budget from ${held.payer}`;
        if (seen !== undefined) {
          const paid = await this.landed(held);
          if (paid === undefined) return UNCONFIRMED;
          if (paid) return this.paidButRefused(id, held, held.identity.transaction, error, {});
          this.store.release(held.identity);
        }
        return { status: 409, body: { ok: false, error, ...(await this.snapshot(id)) }, headers: {} };
      }
      if (seen === undefined) this.store.hold(held.identity);
      const settlement = await collect(this.env, held).catch((error: unknown) => {
        console.error("settle", error);
        return undefined;
      });
      let transaction = settlement?.success ? settlement.transaction : undefined;
      if (transaction === undefined) {
        const paid = seen === undefined && refusedBeforeSubmitting(settlement) ? false : await this.landed(held);
        if (paid === undefined) return UNCONFIRMED;
        if (paid) transaction = held.identity.transaction;
      }
      if (transaction === undefined) {
        this.store.release(held.identity);
        if (settlement === undefined || settlement.success) return { status: 502, body: { error: "facilitator_unavailable" }, headers: {} };
        const error = { error: settlement.errorReason, message: settlement.errorMessage ?? "The payment could not be collected." };
        return { status: settlement.response.status, body: error, headers: settlement.headers };
      }
      const headers = settlement?.success ? settlement.headers : {};
      await this.settle();
      const outcome = await this.step(pathname, Effect.succeed({ amount: RETAINER_CENTS }), payer(held.payer));
      if (outcome.status === 200) return this.store.settled(held.identity, { status: 200, body: { ok: true, transaction, ...(await this.snapshot(id)) }, headers });
      if (outcome.status !== 409) throw new Error(`retain paid but answered ${outcome.status}: ${outcome.error}`);
      return this.paidButRefused(id, held, transaction, outcome.error, headers);
    });
  }

  /** Whether the budget took what `send` sends, as of today; a refusal by its rules is an answer, not a failure. */
  private take(send: Effect.Effect<unknown, Rejected | NotTheCaller, Budgets>): Promise<boolean> {
    return this.gated(async () => {
      await this.settle();
      const taken = await this.run(
        send.pipe(
          Effect.as(true),
          Effect.catchTags({ Rejected: () => Effect.succeed(false), NotTheCaller: ({ who }) => Effect.die(`${who} was sent as another caller`) }),
        ),
      );
      if (taken) await this.schedule(await this.current());
      return taken;
    });
  }

  // spec/index.md, "Only the budget's customer merges a hired job's pull request, by the job's deadline"; spec/work/index.md, "A merge counts only for the Contractor's issues in the pull request's own repository that it closes, and only when it merged into the default branch"
  async merge(job: number, account: string): Promise<boolean> {
    return this.take(Budgets.use((budgets) => budgets.send(OWN, { type: "merge", job, who: account }, merger(account))));
  }

  // spec/index.md, "Only the Contractor records that its check of a hired job's pull request passed"; spec/work/index.md, "A check passes only when every check run and status on the merged pull request's head commit completed and succeeded, at least one did, and every check its base branch requires is among them"
  async passCheck(job: number, app: string): Promise<boolean> {
    return this.take(Budgets.use((budgets) => budgets.send(OWN, { type: "passCheck", job, who: app }, checker(app))));
  }

  // spec/index.md, "Story: Claim a job"
  /** Hires the account `agent` that `login` is linked to for the job it claimed, on the terms of its kind, if the budget can hire it, as the Contractor relaying the claim. */
  async claim(id: string, authorization: string | null, { job, asked, agent, login }: Hire): Promise<Answer> {
    const caller = await this.run(bearer(this.env.BEARER_TOKENS, authorization));
    if (caller === undefined) return { status: 401, body: { ok: false, error: "sign in: send Authorization: Bearer <token>" }, headers: {} };
    if (caller.by !== "Contractor") return { status: 403, body: { ok: false, error: "a claim is relayed as the Contractor" }, headers: {} };
    return this.gated(async () => {
      const budget = await this.settle();
      const terms = claimed(budget, job, asked, agent, caller.who);
      if (terms.status !== "Committed") {
        const kind = claimedKind(budget, asked);
        const error = budget.hired.includes(job) ? `job ${job} is already claimed` : `this ${budget.status} budget cannot hire a ${kind} job ${job} at ${usdc(claimFee(kind))} USDC now`;
        return { status: 409, body: { ok: false, error, ...(await this.snapshot(id)) }, headers: {} };
      }
      const { kind, fee, deadline } = terms;
      const outcome = await this.step(`/api/budgets/${id}/commit`, Effect.succeed({ job, kind, fee, agent, deadline }), caller);
      if (outcome.status !== 200) return { status: outcome.status, body: { ok: false, error: outcome.error, ...(await this.snapshot(id)) }, headers: {} };
      const due = new Date((this.store.origin(budget.now) ?? Date.now()) + (deadline + 1) * this.dayMs).toISOString();
      const reply = `@${login} is hired for ${kind.toLowerCase()} job ${job} of budget ${id}: ${usdc(fee)} USDC, merged by ${due}. The fee is paid to ${agent} once the work merges after a passing check.`;
      return { status: 200, body: { ok: true, hired: { job, kind, fee, deadline, due, agent }, reply, ...(await this.snapshot(id)) }, headers: {} };
    });
  }

  private landed(held: Held): Promise<boolean | undefined> {
    return credited(this.env, held, 6).catch((error: unknown) => {
      console.error("mirror", error);
      return undefined;
    });
  }

  private async paidButRefused(id: string, held: Held, transaction: string, error: string, headers: Record<string, string>): Promise<Answer> {
    console.error("retain paid but refused", id, transaction);
    const snapshot = await this.snapshot(id);
    return this.store.settled(held.identity, { status: 409, body: { ok: false, error, snapshot, transaction }, headers });
  }

  // spec/index.md, "Story: Fund a budget"
  async fund(id: string, pathname: string, funding: Funding): Promise<Answer> {
    return this.gated(async () => {
      const seen = this.store.funding(funding.transaction);
      if (seen !== undefined) return seen;
      const budget = await this.settle();
      const accepted = Date.now();
      const origin = this.store.origin(budget.now);
      const periodEnd = Math.floor((funding.periodEnd * 1000 - (origin ?? accepted)) / this.dayMs);
      const outcome = await this.step(pathname, Effect.succeed({ amount: funding.cents, periodEnd }), funder(funding.funder));
      if (outcome.status === 409) return { status: 409, body: { ok: false, error: outcome.error, ...(await this.snapshot(id)) }, headers: {} };
      if (outcome.status !== 200) throw new Error(`fund answered ${outcome.status}: ${outcome.error}`);
      if (origin === undefined) this.store.began(accepted);
      const body = { ok: true, transaction: funding.transaction, ...(await this.snapshot(id)) };
      return this.store.funded(funding.transaction, { status: 200, body, headers: {} });
    });
  }
}

export class PaymentsDO extends DurableObject {
  async claim({ transaction, fingerprint }: PaymentIdentity, budget: string): Promise<string | undefined> {
    this.ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS claims (transaction_id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, budget TEXT NOT NULL)",
    );
    this.ctx.storage.sql.exec(
      "INSERT INTO claims (transaction_id, fingerprint, budget) VALUES (?, ?, ?) ON CONFLICT DO NOTHING",
      transaction,
      fingerprint,
      budget,
    );
    const [row] = this.ctx.storage.sql
      .exec<{ fingerprint: string; budget: string }>("SELECT fingerprint, budget FROM claims WHERE transaction_id = ?", transaction)
      .toArray();
    return row?.fingerprint === fingerprint ? row.budget : undefined;
  }
}

type Handled = { readonly status: number; readonly body: unknown };

type Read<A> = { readonly ok: true; readonly value: A } | { readonly ok: false; readonly answer: Handled };

/** What `read` reads of an installation's repositories, with a token for that installation. */
const readGitHub = async <A, E>(env: SmartContractorEnv, installation: number, read: Effect.Effect<A, E, GitHubAccess | HttpClient.HttpClient>): Promise<Read<A>> => {
  const minted = await installationToken(env, installation);
  if (minted.kind === "unconfigured") return { ok: false, answer: { status: 503, body: { error: "github_not_configured" } } };
  if (minted.kind === "refused") return { ok: false, answer: { status: 502, body: { error: "github_token_refused", status: minted.status } } };
  const access = Layer.succeed(GitHubAccess, { api: env.GITHUB_API ?? "https://api.github.com", token: minted.token });
  const exit = await Effect.runPromiseExit(Effect.provide(read, Layer.mergeAll(FetchHttpClient.layer, access)));
  if (Exit.isSuccess(exit)) return { ok: true, value: exit.value };
  console.error("github", JSON.stringify(Cause.squash(exit.cause)));
  return { ok: false, answer: { status: 502, body: { error: "github_unavailable" } } };
};

/** The accounts whose text on an issue is the Contractor's: the App's own, and the account it posts with. */
const contractors = (env: SmartContractorEnv): string[] => [`${env.GITHUB_APP_SLUG}[bot]`, ...(env.CONTRACTOR_LOGIN ? [env.CONTRACTOR_LOGIN] : [])];

/** Reads the check of a commit whose merges budgets took, and records a pass for each such job once it passes; a job whose budget refuses the pass is never read again. */
const checkCommit = async (env: SmartContractorEnv, { installation, repository, sha }: Checked): Promise<Read<{ budget: string; job: number }[]>> => {
  const merges = env.MERGES.getByName("merges");
  const awaiting = await merges.awaiting(repository.id, sha);
  const passed: { budget: string; job: number }[] = [];
  for (const base of new Set(awaiting.map((waiting) => waiting.base))) {
    const read = await readGitHub(env, installation, checkPassed(repository.fullName, sha, base));
    if (!read.ok) return read;
    if (!read.value) continue;
    for (const { budget, job } of awaiting.filter((waiting) => waiting.base === base)) {
      if (await env.BUDGETS.getByName(budget).passCheck(job, env.GITHUB_APP_SLUG)) passed.push({ budget, job });
      await merges.settled(budget, job);
    }
  }
  return { ok: true, value: passed };
};

/** A pull request closed: when it merged, each job of the Contractor's issues it closes is merged in the name of the account the user who merged linked, and its check is read. */
const closedPull = async (env: SmartContractorEnv, pull: Closed): Promise<Handled> => {
  if (!pull.merged || pull.mergedBy === undefined) return { status: 202, body: { ok: true, ignored: "pull_request.closed without a merge" } };
  const account = await env.LINKS.getByName("links").account(String(pull.mergedBy));
  if (account === undefined) return { status: 200, body: { ok: true, merged: [], passed: [], unlinked: pull.mergedBy } };
  const closing = { repository: pull.repository.id, slug: pull.repository.fullName, number: pull.number, merged: pull.merged, intoDefaultBranch: pull.intoDefaultBranch };
  const read = await readGitHub(env, pull.installation, jobsMerged(closing, contractors(env)));
  if (!read.ok) return read.answer;
  const merged: { budget: string; job: number }[] = [];
  for (const { budget, number: job } of read.value) {
    if (!SAFE_ID.test(budget) || !Number.isSafeInteger(job)) continue;
    if (!(await env.BUDGETS.getByName(budget).merge(job, account))) continue;
    await env.MERGES.getByName("merges").merged(budget, job, pull.repository.id, pull.head, pull.base);
    merged.push({ budget, job });
  }
  if (merged.length === 0) return { status: 200, body: { ok: true, merged, passed: [] } };
  const passed = await checkCommit(env, { installation: pull.installation, repository: pull.repository, sha: pull.head });
  return passed.ok ? { status: 200, body: { ok: true, merged, passed: passed.value } } : passed.answer;
};

/**
 * A delivery from the App: refused unless GitHub signed exactly these bytes with the webhook secret. Installation and
 * repository events update which repositories the Contractor may work on; pull request, check suite and status events
 * record merges and passing checks.
 */
const webhook = async (request: Request, env: SmartContractorEnv): Promise<Handled> => {
  if (env.GITHUB_WEBHOOK_SECRET === undefined) return { status: 503, body: { error: "github_not_configured" } };
  const read = await readBounded(request, MAX_WEBHOOK_BYTES);
  if (!read.ok) return { status: read.status, body: { ok: false, error: read.error } };
  if (!(await signedByGitHub(env.GITHUB_WEBHOOK_SECRET, read.bytes, request.headers.get("x-hub-signature-256")))) {
    return { status: 401, body: { ok: false, error: "not signed with the App's webhook secret" } };
  }
  const event = request.headers.get("x-github-event") ?? "";
  const payload = parseJson(read.bytes);
  const delivery = payload === undefined ? undefined : deliveryOf(event, payload.data);
  if (delivery === undefined) return { status: 400, body: { ok: false, error: `not what GitHub sends for ${event || "an event"}` } };
  if (delivery.kind === "ignored") return { status: 202, body: { ok: true, ignored: delivery.event } };
  if (delivery.kind === "closed") return closedPull(env, delivery.pull);
  if (delivery.kind === "checked") {
    const passed = await checkCommit(env, delivery.commit);
    return passed.ok ? { status: 200, body: { ok: true, passed: passed.value } } : passed.answer;
  }
  const applied = await env.INSTALLATIONS.getByName("installations").apply(read.bytes, delivery.change);
  return { status: 200, body: { ok: true, applied } };
};

const REPOSITORY_PATH = /^\/api\/github\/repos\/([^/]+)\/([^/]+)$/;

/**
 * Whether the App is installed on a public repository, and where to install it. Anyone may ask, so a private
 * repository answers as one the App is not installed on: the route never confirms that a guessed private name exists.
 */
const installation = async (match: RegExpExecArray, env: SmartContractorEnv): Promise<Response> => {
  const slug = slugOf(match[1] ?? "", match[2] ?? "");
  if (slug === undefined) return jsonResponse({ ok: false, error: "not a repository: /api/github/repos/<owner>/<name>" }, 400);
  const installed = (await env.INSTALLATIONS.getByName("installations").installation(slug))?.private === false;
  return jsonResponse({ repository: slug, installed, install: installUrl(env) });
};

// spec/work/index.md, "A link is stored only when both the GitHub sign-in and the account's signature check out, and changes only with a new sign-in and signature"
/** Each GitHub user's link to the Hedera account it is paid at, and the one challenge it may sign next, kept under the user's id: a login can change hands, an id never does. */
export class LinksDO extends DurableObject {
  constructor(ctx: DurableObjectState, env: Cloudflare.Env) {
    super(ctx, env);
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS links (user_id TEXT PRIMARY KEY, account TEXT NOT NULL)");
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS challenges (user_id TEXT PRIMARY KEY, account TEXT NOT NULL, challenge TEXT NOT NULL, expires INTEGER NOT NULL)");
  }

  /** A new challenge for the user `user`, signed in as `login`, to sign with `account`'s key, in place of any it was given before. */
  challenge(user: string, login: string, account: string): string {
    const expires = Date.now() + CHALLENGE_MS;
    const challenge = challengeText(login, account, crypto.randomUUID(), expires);
    this.ctx.storage.sql.exec(
      "INSERT INTO challenges (user_id, account, challenge, expires) VALUES (?, ?, ?, ?) ON CONFLICT (user_id) DO UPDATE SET account = excluded.account, challenge = excluded.challenge, expires = excluded.expires",
      user,
      account,
      challenge,
      expires,
    );
    return challenge;
  }

  /** The challenge the user `user` was given for `account`, while it can still be signed. */
  pending(user: string, account: string): string | undefined {
    const [row] = this.ctx.storage.sql
      .exec<{ challenge: string; expires: number }>("SELECT challenge, expires FROM challenges WHERE user_id = ? AND account = ?", user, account)
      .toArray();
    return row !== undefined && row.expires > Date.now() ? row.challenge : undefined;
  }

  /** Links the user `user` to `account` as the spec allows, using up the challenge signed: true when the link is now `account`. */
  link(user: string, account: string, challenge: string, signed: boolean): boolean {
    return this.ctx.storage.transactionSync(() => {
      const fresh = signed && this.pending(user, account) === challenge;
      if (fresh) this.ctx.storage.sql.exec("DELETE FROM challenges WHERE user_id = ?", user);
      const current = this.account(user) ?? "";
      const after = linkAfter(current, { login: user, account, signed: fresh });
      if (after !== current) {
        this.ctx.storage.sql.exec("INSERT INTO links (user_id, account) VALUES (?, ?) ON CONFLICT (user_id) DO UPDATE SET account = excluded.account", user, after);
      }
      return fresh && after === account;
    });
  }

  /** The account the user `user` is linked to, if it is. */
  account(user: string): string | undefined {
    const [row] = this.ctx.storage.sql.exec<{ account: string }>("SELECT account FROM links WHERE user_id = ?", user).toArray();
    return row?.account;
  }
}

/** A claim the Contractor hires on: the job, the kind asked for, the account the claimant's login is linked to, and the login. */
interface Hire {
  readonly job: number;
  readonly asked: JobKind;
  readonly agent: string;
  readonly login: string;
}

const usdc = (cents: number): string => (cents / 100).toFixed(2);

const LINK_BODY = 'the body is { "account": "0.0.1234", "challenge": "<the challenge>", "signature": "<base64>" }';

type Endpoint = (typeof instances.Endpoint)[number];

type BudgetRoute =
  | { readonly kind: "ok"; readonly id: string; readonly endpoint: Endpoint }
  | { readonly kind: "invalid" }
  | { readonly kind: "other method" }
  | { readonly kind: "none" };

/** The endpoint of the spec whose method and path the request's are, with the budget it names (spec/index.md, "Story: Reach the Contractor over HTTP"). */
const parseBudgetPath = (method: string, pathname: string): BudgetRoute => {
  let found: BudgetRoute = { kind: "none" };
  for (const endpoint of instances.Endpoint) {
    const raw = idOn(endpoint, pathname);
    if (raw === undefined) continue;
    let id: string;
    try {
      id = decodeURIComponent(raw);
    } catch {
      return { kind: "invalid" };
    }
    if (!SAFE_ID.test(id)) return { kind: "invalid" };
    if (endpoint.method.toUpperCase() === method) return { kind: "ok", id, endpoint };
    found = { kind: "other method" };
  }
  return found;
};

const secured = (response: Response): Response => {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(securityHeaders)) headers.set(name, value);
  headers.set("cache-control", "no-store");
  return new Response(response.body, { status: response.status, headers });
};

const mirrorOf = (env: SmartContractorEnv) => mirrorNode(env.MIRROR_NODE ?? mirrorNodeUrlForNetwork(env.NETWORK));

const linkedBody = (read: BodyRead) => {
  if (!read.ok || !isRecord(read.data)) return undefined;
  const { account, challenge, signature } = read.data;
  if (typeof account !== "string" || !ACCOUNT.test(account) || typeof challenge !== "string" || typeof signature !== "string") return undefined;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(signature)) return undefined;
  return { account, challenge, signature: Uint8Array.from(Buffer.from(signature, "base64")) };
};

/** GitHub sign-in, an agent's link from its login to its Hedera account, and the claims agents comment, relayed as the Contractor; undefined for any other path. */
const agentRoute = async (request: Request, url: URL, env: SmartContractorEnv): Promise<Response | undefined> => {
  const route = `${request.method} ${url.pathname}`;
  const links = () => env.LINKS.getByName("links");
  const signInFirst = () => jsonResponse({ ok: false, error: "sign in with GitHub first" }, 401);
  if (route === "GET /api/github/login" || route === "GET /api/github/callback") {
    if (!signInConfigured(env)) return jsonResponse({ error: "github_sign_in_not_configured" }, 503);
    return secured(route === "GET /api/github/login" ? startSignIn(env, url) : await finishSignIn(env, request, url));
  }
  if (route === "GET /api/github/session") {
    const user = await sessionUser(env, request);
    return user === undefined ? signInFirst() : jsonResponse({ login: user.login, account: (await links().account(user.id)) ?? null });
  }
  if (route === "POST /api/link/challenge") {
    const user = await sessionUser(env, request);
    if (user === undefined) return signInFirst();
    const read = await readJsonBounded(request, MAX_BODY_BYTES);
    const account = read.ok && isRecord(read.data) && typeof read.data.account === "string" && ACCOUNT.test(read.data.account) ? read.data.account : undefined;
    if (account === undefined) return jsonResponse({ ok: false, error: 'the body is { "account": "0.0.1234" }' }, 400);
    return jsonResponse({ challenge: await links().challenge(user.id, user.login, account) });
  }
  if (route === "POST /api/link") {
    const user = await sessionUser(env, request);
    if (user === undefined) return signInFirst();
    const body = linkedBody(await readJsonBounded(request, MAX_BODY_BYTES));
    if (body === undefined) return jsonResponse({ ok: false, error: LINK_BODY }, 400);
    const { account, challenge, signature } = body;
    if ((await links().pending(user.id, account)) !== challenge) {
      return jsonResponse({ ok: false, error: "ask for a new challenge: this one was not given to you for this account, or is used or expired" }, 409);
    }
    const key = await mirrorOf(env).accountKey(account).catch((error: unknown) => {
      console.error("mirror", error);
      return null;
    });
    if (key === null) return jsonResponse({ error: "mirror_unavailable" }, 502);
    if (key === undefined) return jsonResponse({ ok: false, error: `${account} has no single Ed25519 or ECDSA key on the mirror node` }, 400);
    const signed = signedBy(key, challenge, signature);
    if (!signed) return jsonResponse({ ok: false, error: `the signature is not ${account}'s signature of the challenge` }, 401);
    if (!(await links().link(user.id, account, challenge, signed))) {
      return jsonResponse({ ok: false, error: "ask for a new challenge: this one was used or expired before it was signed" }, 409);
    }
    return jsonResponse({ ok: true, login: user.login, account });
  }
  if (route === "POST /api/claims") {
    const authorization = request.headers.get("authorization");
    const caller = await Effect.runPromise(bearer(env.BEARER_TOKENS, authorization));
    if (caller?.by !== "Contractor") return jsonResponse({ ok: false, error: "a claim is relayed as the Contractor" }, caller === undefined ? 401 : 403);
    if (!env.CONTRACTOR_LOGIN) return jsonResponse({ error: "claims_not_configured" }, 503);
    const read = await readJsonBounded(request, MAX_BODY_BYTES);
    const found = claimIn(read.ok ? read.data : undefined, env.CONTRACTOR_LOGIN);
    if ("ignored" in found) return jsonResponse({ ok: true, recorded: false, ignored: found.ignored }, 202);
    if (!SAFE_ID.test(found.budget)) return jsonResponse({ ok: true, recorded: false, ignored: "the issue names no budget of the Contractor's" }, 202);
    const agent = await links().account(found.user);
    if (agent === undefined) {
      const reply = `@${found.login} has no Hedera account linked: link one at /link, then claim again.`;
      return jsonResponse({ ok: false, recorded: false, error: "the login is linked to no Hedera account", reply }, 409);
    }
    const usdcToken = env.NETWORK === "hedera:mainnet" ? HEDERA_MAINNET_USDC : HEDERA_TESTNET_USDC;
    const holds = await mirrorOf(env).canHold(agent, usdcToken).catch(() => undefined);
    const { status, body } = await env.BUDGETS.getByName(found.budget).claim(found.budget, authorization, { job: found.job, asked: found.asked, agent, login: found.login });
    const hired: unknown = body;
    if (status !== 200 || holds === true || !isRecord(hired)) return jsonResponse(hired, status);
    const warning = holds === false ? `${agent} cannot hold USDC yet` : `whether ${agent} can hold USDC could not be checked`;
    return jsonResponse({ ...hired, associated: holds ?? null, reply: `${String(hired.reply)} ${warning}: associate it with ${usdcToken} before the merge, or nothing is sent.` }, status);
  }
  return undefined;
};

const worker = {
  async fetch(request: Request, env: SmartContractorEnv): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/api/health") {
      return jsonResponse({ ok: true });
    }
    if (url.pathname === "/api/github/webhook") {
      if (request.method !== "POST") return jsonResponse({ error: "method not allowed" }, 405);
      const { status, body } = await webhook(request, env);
      return jsonResponse(body, status);
    }
    const repository = REPOSITORY_PATH.exec(url.pathname);
    if (repository !== null) {
      if (request.method !== "GET") return jsonResponse({ error: "method not allowed" }, 405);
      return installation(repository, env);
    }
    const agents = await agentRoute(request, url, env);
    if (agents !== undefined) return agents;
    if (url.pathname === "/api/mcp") {
      if (request.method !== "POST") return jsonResponse({ error: "method not allowed" }, 405, { allow: "POST" });
      const read = await readJsonBounded(request, MAX_BODY_BYTES);
      if (!read.ok) return jsonResponse({ jsonrpc: "2.0", id: null, error: { code: -32700, message: read.error } }, read.status);
      const answered = await answer(read.data, url.origin, request.headers.get("authorization"), (routed) => worker.fetch(routed, env));
      return answered === undefined ? new Response(null, { status: 202, headers: securityHeaders }) : jsonResponse(answered);
    }
    const route = parseBudgetPath(request.method, url.pathname);
    if (route.kind === "invalid") {
      return jsonResponse({ ok: false, error: "invalid budget id" }, 400);
    }
    if (route.kind === "other method") {
      return jsonResponse({ error: "method not allowed" }, 405);
    }
    if (route.kind === "none") {
      return jsonResponse({ error: "not found" }, 404);
    }
    const { id, endpoint } = route;
    const stub = env.BUDGETS.getByName(id);
    if (endpoint.method === "Get") {
      return jsonResponse(await stub.read(id));
    }
    if (endpoint.does === "retain") {
      const held = await hold(request, env);
      if (held.kind === "answer") {
        const { status, headers } = held.response;
        return jsonResponse(await held.response.json(), status, Object.fromEntries(headers));
      }
      const owner = await env.PAYMENTS.getByName("payments").claim(held.held.identity, id);
      if (owner !== id) {
        return jsonResponse({ ok: false, error: "this payment has already been used" }, 409);
      }
      const { status, body, headers } = await stub.retain(id, url.pathname, held.held);
      return jsonResponse(body, status, headers);
    }
    const read = await readJsonBounded(request, MAX_BODY_BYTES);
    if (endpoint.does === "fund") {
      const escrow = hederaEscrow(env);
      if (escrow === undefined) return jsonResponse({ error: "escrow_not_configured" }, 503);
      const transaction = escrowTransaction(read);
      if (transaction === undefined) return jsonResponse({ ok: false, error: FUND_BODY }, 400);
      const found = await Effect.runPromise(
        escrow.funding(await sha256(id), transaction).pipe(
          Effect.map((funding) => ({ kind: "funded" as const, funding })),
          Effect.catchTags({
            Unconfirmed: () => Effect.succeed({ kind: "answer" as const, status: 503, body: { error: "funding_unconfirmed", message: FUNDING_UNCONFIRMED } }),
            NotFunding: ({ reason }) => Effect.succeed({ kind: "answer" as const, status: 400, body: { ok: false, error: reason } }),
            Unreachable: ({ reason }) =>
              Effect.as(
                Effect.sync(() => console.error("mirror", reason)),
                { kind: "answer" as const, status: 502, body: { error: "mirror_unavailable" } },
              ),
          }),
        ),
      );
      if (found.kind === "answer") return jsonResponse(found.body, found.status);
      const { status, body } = await stub.fund(id, url.pathname, found.funding);
      return jsonResponse(body, status);
    }
    const { status, body } = await stub.post(id, url.pathname, request.headers.get("authorization"), read);
    return jsonResponse(body, status);
  },
} satisfies ExportedHandler<SmartContractorEnv>;

export default worker;
