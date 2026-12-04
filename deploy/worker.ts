import { DurableObject } from "cloudflare:workers";
import { Data, Effect, Layer, ManagedRuntime } from "effect";
import { type Budget, committed, enabled, grace, instances, jobAt, maxJobs, paidOut } from "../gen/index.ts";
import type { Sent } from "../src/ledger.ts";
import { Budgets, type Kept, type Logs, budgetsIn, reason } from "../src/app.vibe";
import { idOn } from "../src/kinds/endpoint.vibe";
import { posted } from "../src/routes.vibe";
import { type Caller, bearer, clock, payer } from "../src/sign-in.auth.vibe";
import type { SmartContractorEnv } from "../alchemy.run.ts";
import { type Held, type PaymentIdentity, RETAINER_CENTS, type RetainerEnv, collect, credited, hold } from "./retainer.ts";

interface BudgetSnapshot {
  readonly id: string;
  readonly budget: Budget;
  readonly money: {
    readonly buildCommitted: number;
    readonly buildPaid: number;
    readonly writeCommitted: number;
    readonly writePaid: number;
  };
  readonly log: readonly Sent[];
}

const MAX_BODY_BYTES = 16_384;
const SAFE_ID = /^[a-zA-Z0-9._-]{1,64}$/;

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

const readJsonBounded = async (request: Request, maxBytes: number): Promise<BodyRead> => {
  const contentLength = request.headers.get("content-length");
  if (contentLength !== null) {
    const parsedLength = Number(contentLength);
    if (Number.isFinite(parsedLength) && parsedLength > maxBytes) {
      return { ok: false, status: 413, error: "request body too large" };
    }
  }
  if (!request.body) {
    return { ok: false, status: 400, error: "invalid JSON body" };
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
    return { ok: false, status: 400, error: "invalid JSON body" };
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return { ok: true, data: JSON.parse(new TextDecoder().decode(merged)) as unknown };
  } catch {
    return { ok: false, status: 400, error: "invalid JSON body" };
  }
};

class Unreadable extends Data.TaggedError("Unreadable")<{ readonly status: 400 | 413; readonly error: string }> {}

/** What the request's body carries for a step, judged only once the caller may send that step. */
const carried = (read: BodyRead): Effect.Effect<Record<string, unknown>, Unreadable> => {
  if (!read.ok) return Effect.fail(new Unreadable({ status: read.status, error: read.error }));
  if (!isRecord(read.data)) return Effect.fail(new Unreadable({ status: 400, error: "body must be a JSON object with what the step carries" }));
  if ("by" in read.data || "who" in read.data) return Effect.fail(new Unreadable({ status: 400, error: "the sender comes from sign-in, not from the body" }));
  return Effect.succeed(read.data);
};

const DAY_LENGTH_MS = /^[1-9][0-9]{0,10}$/;

const dueDays = (budget: Budget): number[] => [
  ...Array.from({ length: maxJobs }, (_, index) => jobAt(budget, index + 1))
    .filter((job) => job.status === "Committed")
    .flatMap((job) => [job.deadline + 1, job.deadline + grace + 1]),
  ...(budget.status === "Active" ? [budget.periodEnd + 1] : []),
];

const nextDueDay = (budget: Budget): number | undefined => {
  const later = dueDays(budget).filter((day) => day > budget.now);
  return later.length === 0 ? undefined : Math.min(...later);
};

type BudgetEnv = RetainerEnv & { readonly DAY_LENGTH_MS: string; readonly SENDER_TOKENS: string };

/** The Durable Object's SQLite: the log of the one budget it holds, whatever id it is asked by, and the moment its day 0 began. */
class BudgetStore implements Logs {
  constructor(
    private readonly storage: DurableObjectStorage,
    private readonly dayMs: number,
  ) {
    storage.sql.exec("CREATE TABLE IF NOT EXISTS budget_events (seq INTEGER PRIMARY KEY AUTOINCREMENT, event TEXT NOT NULL, by_role TEXT NOT NULL)");
    storage.sql.exec("CREATE TABLE IF NOT EXISTS budget_clock (id INTEGER PRIMARY KEY CHECK (id = 0), origin_ms INTEGER NOT NULL)");
    storage.sql.exec("CREATE TABLE IF NOT EXISTS payments (transaction_id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, answer TEXT)");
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
  private scheduled = false;

  constructor(ctx: DurableObjectState, env: BudgetEnv) {
    super(ctx, env);
    if (!DAY_LENGTH_MS.test(env.DAY_LENGTH_MS)) throw new Error(`DAY_LENGTH_MS is not a whole number of milliseconds: ${env.DAY_LENGTH_MS}`);
    this.dayMs = Number(env.DAY_LENGTH_MS);
    this.store = new BudgetStore(ctx.storage, this.dayMs);
    this.budgets = ManagedRuntime.make(Layer.effect(Budgets, budgetsIn(this.store)));
  }

  private run<A, E>(effect: Effect.Effect<A, E, Budgets>): Promise<A> {
    return this.budgets.runPromise(effect);
  }

  private async snapshot(id: string): Promise<BudgetSnapshot> {
    const { budget, log } = await this.run(Budgets.use((budgets) => Effect.all({ budget: budgets.get(OWN), log: budgets.log(OWN) })));
    const money = {
      buildCommitted: committed(budget, "Build"),
      buildPaid: paidOut(budget, "Build"),
      writeCommitted: committed(budget, "Write"),
      writePaid: paidOut(budget, "Write"),
    };
    return { id, budget, money, log };
  }

  private async schedule(budget: Budget): Promise<void> {
    const origin = this.store.origin(budget.now);
    if (origin === undefined) return;
    const day = nextDueDay(budget);
    if (day === undefined) await this.ctx.storage.deleteAlarm();
    else await this.ctx.storage.setAlarm(origin + day * this.dayMs);
    this.scheduled = true;
  }

  // spec/index.md, "Time passes"
  private async settle(): Promise<Budget> {
    const budget = await this.run(Budgets.use((budgets) => budgets.get(OWN)));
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
    return this.ctx.blockConcurrencyWhile(async () => {
      await this.settle();
      return this.snapshot(id);
    });
  }

  async post(id: string, pathname: string, authorization: string | null, read: BodyRead): Promise<Answer> {
    const caller = await this.run(bearer(this.env.SENDER_TOKENS, authorization));
    if (caller === undefined) return { status: 401, body: { ok: false, error: "sign in: send Authorization: Bearer <token>" }, headers: {} };
    return this.ctx.blockConcurrencyWhile(async () => {
      await this.settle();
      const outcome = await this.step(pathname, carried(read), caller);
      if (outcome.status === 404) return { status: 404, body: { error: outcome.error }, headers: {} };
      if (outcome.status === 200) return { status: 200, body: { ok: true, ...(await this.snapshot(id)) }, headers: {} };
      if (outcome.status === 409) return { status: 409, body: { ok: false, error: outcome.error, ...(await this.snapshot(id)) }, headers: {} };
      return { status: outcome.status, body: { ok: false, error: outcome.error }, headers: {} };
    });
  }

  override async alarm(): Promise<void> {
    this.scheduled = false;
    await this.ctx.blockConcurrencyWhile(() => this.settle());
  }

  async retain(id: string, pathname: string, held: Held): Promise<Answer> {
    return this.ctx.blockConcurrencyWhile(async () => {
      const seen = this.store.payment(held.identity);
      if (seen?.answer) return JSON.parse(seen.answer) as Answer;
      const budget = await this.settle();
      if (seen === undefined) {
        if (!enabled(budget, { type: "retain", amount: RETAINER_CENTS, who: held.payer }, "Customer")) {
          const error = `retain is not allowed for this ${budget.status} budget from ${held.payer}`;
          return { status: 409, body: { ok: false, error, ...(await this.snapshot(id)) }, headers: {} };
        }
        this.store.hold(held.identity);
      }
      const settlement = await collect(this.env, held).catch((error: unknown) => {
        console.error("settle", error);
        return undefined;
      });
      let transaction = settlement?.success ? settlement.transaction : undefined;
      if (transaction === undefined) {
        const inDoubt = settlement === undefined || /DUPLICATE_TRANSACTION/.test(settlement.errorMessage ?? "");
        const paid = inDoubt ? await credited(this.env, held, 6) : false;
        if (paid === undefined) {
          const message = "The payment may still go through. Retry with the same payment: it is never charged twice.";
          return { status: 503, body: { error: "payment_unconfirmed", message }, headers: {} };
        }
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
      const snapshot = await this.snapshot(id);
      if (outcome.status === 200) return this.store.settled(held.identity, { status: 200, body: { ok: true, transaction, ...snapshot }, headers });
      if (outcome.status !== 409) throw new Error(`retain paid but answered ${outcome.status}: ${outcome.error}`);
      console.error("retain paid but refused", id, transaction);
      return this.store.settled(held.identity, { status: 409, body: { ok: false, error: outcome.error, snapshot, transaction }, headers });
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

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/api/health") {
      return jsonResponse({ ok: true });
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
    const { status, body } = await stub.post(id, url.pathname, request.headers.get("authorization"), read);
    return jsonResponse(body, status);
  },
} satisfies ExportedHandler<SmartContractorEnv>;
