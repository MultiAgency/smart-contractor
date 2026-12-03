import { DurableObject } from "cloudflare:workers";
import {
  type Budget,
  type Event,
  type Role,
  committed,
  enabled,
  instances,
  paidOut,
  parseEvent,
  parseSender,
  step,
} from "../gen/index.ts";
import { type Sent, replay } from "../src/ledger.ts";
import type { ContractorWorkerEnv } from "../alchemy.run.ts";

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

type DispatchResult =
  | { readonly ok: true; readonly snapshot: BudgetSnapshot }
  | { readonly ok: false; readonly error: string; readonly snapshot: BudgetSnapshot };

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

const htmlHeaders = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "public, max-age=300",
  ...securityHeaders,
};

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: jsonHeaders });

const inspectorHtml = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Smart Contractor</title>
    <style>
      body { font-family: system-ui, sans-serif; max-width: 720px; margin: 2rem auto; padding: 0 1rem; line-height: 1.5; }
      pre { background: #111; color: #eee; padding: 1rem; border-radius: 8px; overflow: auto; }
      code { font-family: ui-monospace, monospace; }
    </style>
  </head>
  <body>
    <h1>Smart Contractor, by MultiAgency</h1>
    <p>A customer pays MultiAgency a retainer and funds a budget into escrow each period; the Contractor hires agents for jobs on their repository, each released its fee at cost only when its check passed and the customer merged it by its deadline, and everything not spent goes back to the customer. A verified budget state machine on Cloudflare Workers + SQLite Durable Objects via Alchemy.</p>
    <ul>
      <li><code>GET /api/health</code></li>
      <li><code>GET /api/budgets/:id</code></li>
      <li><code>POST /api/budgets/:id/fund</code> with <code>Authorization: Bearer &lt;token&gt;</code> and <code>{"amount":10000,"periodEnd":30}</code>, and one route like it for each step of a budget; the token says who sends it, in which role, and each route is sent as the spec says</li>
    </ul>
  </body>
</html>`;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const readJsonBounded = async (
  request: Request,
  maxBytes: number,
): Promise<{ readonly ok: true; readonly data: unknown } | { readonly ok: false; readonly status: 400 | 413; readonly error: string }> => {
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

export class BudgetDO extends DurableObject {
  private cache?: { budget: Budget; log: Sent[] };
  private tableReady = false;

  private ensureTable(): void {
    if (this.tableReady) return;
    this.ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS budget_events (seq INTEGER PRIMARY KEY AUTOINCREMENT, event TEXT NOT NULL, by_role TEXT NOT NULL)",
    );
    this.tableReady = true;
  }

  private ensureLoaded(): { budget: Budget; log: Sent[] } {
    if (this.cache) return this.cache;
    this.ensureTable();
    const rows = this.ctx.storage.sql
      .exec<{ event: string; by_role: string }>("SELECT event, by_role FROM budget_events ORDER BY seq ASC")
      .toArray();
    const log: Sent[] = rows.map((row) => {
      const event = parseEvent(JSON.parse(row.event));
      const by = parseSender(row.by_role);
      if (event === undefined || by === undefined) throw new Error(`stored event does not parse: ${row.event} by ${row.by_role}`);
      return { event, by };
    });
    this.cache = { budget: replay(log), log };
    return this.cache;
  }

  private snapshotOf(id: string, budget: Budget, log: readonly Sent[]): BudgetSnapshot {
    const money = {
      buildCommitted: committed(budget, "Build"),
      buildPaid: paidOut(budget, "Build"),
      writeCommitted: committed(budget, "Write"),
      writePaid: paidOut(budget, "Write"),
    };
    return { id, budget, money, log };
  }

  async getSnapshot(id: string): Promise<BudgetSnapshot> {
    const current = this.ensureLoaded();
    return this.snapshotOf(id, current.budget, current.log);
  }

  async dispatch(id: string, event: Event, by: Role): Promise<DispatchResult> {
    const current = this.ensureLoaded();
    if (!enabled(current.budget, event, by)) {
      return {
        ok: false,
        error: `${event.type} is not allowed for this ${current.budget.status} budget`,
        snapshot: this.snapshotOf(id, current.budget, current.log),
      };
    }
    const nextBudget = step(current.budget, event, by);
    try {
      this.ctx.storage.sql.exec(
        "INSERT INTO budget_events (event, by_role) VALUES (?, ?)",
        JSON.stringify(event),
        by,
      );
    } catch (error) {
      this.cache = undefined;
      throw error;
    }
    const nextLog: Sent[] = [...current.log, { event, by }];
    this.cache = { budget: nextBudget, log: nextLog };
    return { ok: true, snapshot: this.snapshotOf(id, nextBudget, nextLog) };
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
    const [before, after] = endpoint.path.split(":id");
    if (!pathname.startsWith(before) || !pathname.endsWith(after) || pathname.length <= before.length + after.length) continue;
    const raw = pathname.slice(before.length, pathname.length - after.length);
    if (raw.includes("/")) continue;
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

interface Caller { readonly by: Role; readonly who: string }

let senders: ReadonlyMap<string, Caller> | undefined;

/** Who a request is from, the role and the person, as its token says: never what its body says. */
const senderOf = (request: Request, env: ContractorWorkerEnv): Caller | undefined => {
  senders ??= new Map(
    Object.entries(JSON.parse(env.SENDER_TOKENS) as Record<string, unknown>).flatMap(([token, signedIn]) => {
      if (!isRecord(signedIn) || typeof signedIn.who !== "string" || signedIn.who === "") return [];
      const by = parseSender(signedIn.role);
      return by === undefined ? [] : [[token, { by, who: signedIn.who }] as const];
    }),
  );
  const token = /^Bearer (\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  return token === undefined ? undefined : senders.get(token);
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/") {
      return new Response(inspectorHtml, { headers: htmlHeaders });
    }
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
      return jsonResponse(await stub.getSnapshot(id));
    }
    const caller = senderOf(request, env);
    if (caller === undefined) {
      return jsonResponse({ ok: false, error: "sign in: send Authorization: Bearer <token>" }, 401);
    }
    if (caller.by !== endpoint.as) {
      return jsonResponse({ ok: false, error: `${endpoint.path} is sent as ${endpoint.as}` }, 403);
    }
    const parsed = await readJsonBounded(request, MAX_BODY_BYTES);
    if (!parsed.ok) {
      return jsonResponse({ ok: false, error: parsed.error }, parsed.status);
    }
    const body = parsed.data;
    if (!isRecord(body)) {
      return jsonResponse({ ok: false, error: "body must be a JSON object with what the step carries" }, 400);
    }
    if ("by" in body || "who" in body) {
      return jsonResponse({ ok: false, error: "the sender comes from sign-in, not from the body" }, 400);
    }
    const event = parseEvent({ ...body, type: endpoint.does, who: caller.who });
    if (event === undefined) {
      return jsonResponse({ ok: false, error: `not what ${endpoint.does} carries` }, 400);
    }
    const { snapshot, ...outcome } = await stub.dispatch(id, event, caller.by);
    return jsonResponse({ ...outcome, ...snapshot }, outcome.ok ? 200 : 409);
  },
} satisfies ExportedHandler<ContractorWorkerEnv>;
