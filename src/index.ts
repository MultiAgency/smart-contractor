import "./window.ts";
import { Hono, type Context } from "hono";
import type { Call } from "./http.ts";
import { hold } from "./paywall.ts";
import { charge, redeliver, release, type Fulfil } from "./sale.ts";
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
  const { payer, requirements, identity } = payment;
  const terms = { token, price: result.price, spread: result.spread, agreeing: result.agreeing, payer, asset: requirements.asset, amount: requirements.amount, transaction: identity?.transaction };

  if (result.verdict !== "verified") {
    return release(call, payment, { token, ...result, charged: false }, { kind: "released", reason: "unverified", ...terms });
  }

  // Unverified answers are free anyway, so only a verified one uses up a free call.
  const freeCallsLeft = payer === undefined ? null : await trials(c.env).claim(payer);
  if (freeCallsLeft !== null) {
    const body = { token, ...result, charged: false, freeCallsLeft };
    return release(call, payment, body, { kind: "released", reason: "free", ...terms });
  }

  return charge(call, payment, sell(result));
});

export { Deliveries } from "./deliveries.ts";
export { Trials } from "./trials.ts";
export default app;
