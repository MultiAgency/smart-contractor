import "./window.ts";
import { Hono, type Context } from "hono";
import { mirrorTransactionId } from "./chain.ts";
import { issueUrl, parseIssue, unworkable } from "./github.ts";
import type { Call } from "./http.ts";
import { DEADLINE_HOURS, job } from "./jobs.ts";
import { hold } from "./paywall.ts";
import { books, charge, redeliver, type Fulfil } from "./sale.ts";
import { read } from "./sources.ts";
import { trials } from "./trials.ts";
import { judge, type Reading, type Verdict } from "./verdict.ts";

type Answer = Verdict & { readings: Reading[] };

/** How long one set of readings serves every buyer. */
const CACHE_MS = 5_000;
let cached: { until: number; answer: Promise<Answer> } | undefined;

function answer(): Promise<Answer> {
  const now = Date.now();
  if (!cached || cached.until <= now) {
    const answer = read().then((readings) => ({ ...judge(readings, Date.now()), readings }));
    cached = { until: now + CACHE_MS, answer };
    answer.catch(() => (cached = undefined));
  }
  return cached.answer;
}

const app = new Hono<{ Bindings: Env }>();

/** What the payment code needs from Hono's context, which is all it may depend on. */
const callOf = (c: Context<{ Bindings: Env }>): Call => ({ request: c.req.raw, env: c.env, ctx: c.executionCtx });

app.get("/price", async (c) => {
  const token = c.req.query("token") ?? "HBAR";
  if (token !== "HBAR") return c.json({ error: "unsupported_token", message: "Only HBAR is priced so far." }, 400);
  const call = callOf(c);

  const sell = (result: Answer): Fulfil => async ({ transaction }) => ({
    body: { token, ...result, charged: true, transaction },
    sold: { product: "price", token, price: result.price, spread: result.spread, agreeing: result.agreeing },
  });
  const again = await redeliver(call, async (collected) => sell(await answer())(collected));
  if (again) return again;

  const payment = await hold(call);
  if (payment instanceof Response) return payment;

  const result = await answer();
  const { payer, requirements } = payment;
  const terms = { token, price: result.price, spread: result.spread, agreeing: result.agreeing, payer, asset: requirements.asset, amount: requirements.amount };

  if (result.verdict !== "verified") {
    books(call, { kind: "released", reason: "unverified", ...terms });
    return c.json({ token, ...result, charged: false });
  }

  // Unverified answers are free anyway, so only a verified one uses up a free call.
  const freeCallsLeft = payer === undefined ? null : await trials(c.env).claim(payer);
  if (freeCallsLeft !== null) {
    books(call, { kind: "released", reason: "free", ...terms });
    return c.json({ token, ...result, charged: false, freeCallsLeft });
  }

  return charge(call, payment, sell(result));
});

app.post("/jobs", async (c) => {
  const request = await c.req.json<{ issue?: unknown; deadlineHours?: unknown }>().catch(() => ({}) as { issue?: unknown; deadlineHours?: unknown });
  const issue = typeof request.issue === "string" ? parseIssue(request.issue) : undefined;
  if (!issue) {
    const message = "Name an open issue in a public repository: https://github.com/owner/repo/issues/12 or owner/repo#12.";
    return c.json({ error: "invalid_issue", message }, 400);
  }
  const deadlineHours = request.deadlineHours ?? DEADLINE_HOURS;
  if (!Number.isInteger(deadlineHours) || (deadlineHours as number) < 1 || (deadlineHours as number) > DEADLINE_HOURS) {
    const message = `deadlineHours is the time a pull request has to be merged: a whole number from 1 to ${DEADLINE_HOURS}.`;
    return c.json({ error: "invalid_deadline", message }, 400);
  }
  const url = issueUrl(issue);
  const call = callOf(c);

  // A job's id is its payment's transaction id, so a payment opens one job however often it is presented.
  const open: Fulfil = async ({ transaction, payer, asset, amount }) => {
    const id = mirrorTransactionId(transaction);
    const opened = await job(c.env, id).open({
      id,
      issue: { ...issue, url },
      deadlineHours: deadlineHours as number,
      payment: { transaction, payer, asset, amount },
    });
    const status = new URL(`/jobs/${id}`, c.req.url).toString();
    return {
      body: { job: id, state: opened.state, issue: opened.issue.url, deadlineHours: opened.deadlineHours, transaction, status },
      sold: { product: "job", job: id, issue: opened.issue.url },
    };
  };
  const again = await redeliver(call, open);
  if (again) return again;

  const reason = await unworkable(c.env, issue).catch((error: unknown) => {
    console.error("github", error);
    return null;
  });
  if (reason === null) return c.json({ error: "github_unavailable", message: "The issue could not be checked. Nothing was charged." }, 502);
  if (reason) return c.json({ error: "unworkable_issue", message: `${reason} Nothing was charged.` }, 422);

  const payment = await hold(call);
  if (payment instanceof Response) return payment;
  return charge(call, payment, open);
});

app.get("/jobs/:id", async (c) => {
  const id = c.req.param("id");
  if (!/^\d+\.\d+\.\d+-\d+-\d{9}$/.test(id)) return c.json({ error: "not_found" }, 404);
  const found = await job(c.env, id).get();
  return found ? c.json(found) : c.json({ error: "not_found" }, 404);
});

export { Deliveries } from "./deliveries.ts";
export { Jobs } from "./jobs.ts";
export { Trials } from "./trials.ts";
export default app;
