import path from "node:path";
import type { Providers } from "@alchemy.run/cloudflare/Providers";
import * as Test from "@alchemy.run/test/Vitest";
import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as HttpBody from "effect/http/HttpBody";
import * as HttpClient from "effect/http/HttpClient";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { resolveStage, workerOnlyProviders } from "vibestack/alchemy";
import Stack from "../alchemy.run.ts";

const stage = resolveStage({ mode: "test", cwd: path.resolve(import.meta.dirname, "..") }).stage;
const providers = await workerOnlyProviders<Providers>({ from: import.meta.url });

const { test, beforeAll, afterAll, deploy, destroy } = Test.make({
  providers,
  dev: true,
  sidecar: false,
  stage,
});

const stack = beforeAll(deploy(Stack));
afterAll(destroy(Stack));

test(
  "serves inspector page and health check with security headers in local workerd",
  Effect.gen(function* () {
    const { url } = yield* stack;
    expect(url).toMatch(/^http:\/\/(?:localhost|127\.0\.0\.1):/);
    const page = yield* HttpClient.get(url);
    expect(page.status).toBe(200);
    expect(page.headers["x-content-type-options"]).toBe("nosniff");
    expect(page.headers["x-frame-options"]).toBe("DENY");
    expect(yield* page.text).toContain("Smart Contractor");
    const health = yield* HttpClient.get(`${url}/api/health`);
    expect(health.status).toBe(200);
    expect(health.headers["x-content-type-options"]).toBe("nosniff");
    expect(yield* health.json).toEqual({ ok: true });
    const badEncoded = yield* HttpClient.get(`${url}/api/budgets/%E0%A4%A`);
    expect(badEncoded.status).toBe(400);
    yield* badEncoded.text;
  }),
);

test(
  "persists a budget from funding to a released build job, at cost, in SQLite DO",
  Effect.gen(function* () {
    const { url, senderTokens } = yield* stack;
    const base = url.replace(/\/$/, "");
    const id = `budget-${Date.now()}`;

    const post = (step: string, body: unknown, headers: Record<string, string> = {}) =>
      HttpClient.post(`${base}/api/budgets/${id}/${step}`, { body: HttpBody.jsonUnsafe(body), headers });
    const send = ({ type, ...carried }: { type: string; [field: string]: unknown }, by: keyof typeof senderTokens) =>
      post(type, carried, { authorization: `Bearer ${Redacted.value(senderTokens[by])}` });

    const unsigned = yield* post("fund", { amount: 10000, periodEnd: 30 });
    expect(unsigned.status).toBe(401);
    yield* unsigned.text;
    const forged = yield* post("fund", { amount: 10000, periodEnd: 30 }, { authorization: "Bearer forged" });
    expect(forged.status).toBe(401);
    yield* forged.text;
    const noRoute = yield* send({ type: "pay" }, "Contractor");
    expect(noRoute.status).toBe(404);
    yield* noRoute.text;
    const otherMethod = yield* HttpClient.get(`${base}/api/budgets/${id}/fund`);
    expect(otherMethod.status).toBe(405);
    yield* otherMethod.text;
    const bodySender = yield* post(
      "fund",
      { amount: 10000, periodEnd: 30, by: "Customer" },
      { authorization: `Bearer ${Redacted.value(senderTokens.Customer)}` },
    );
    expect(bodySender.status).toBe(400);
    expect(yield* bodySender.json).toMatchObject({ ok: false, error: "the sender comes from sign-in, not from the body" });
    const bodyPerson = yield* send({ type: "fund", amount: 10000, periodEnd: 30, who: "agent" }, "Customer");
    expect(bodyPerson.status).toBe(400);
    yield* bodyPerson.text;

    const funded = yield* send({ type: "fund", amount: 10000, periodEnd: 30 }, "Customer");
    expect(funded.status).toBe(200);
    expect(yield* funded.json).toMatchObject({ ok: true, budget: { status: "Active", customer: "customer", funded: 10000, uncommitted: 10000 } });

    const agentCommits = yield* send({ type: "commit", job: 1, kind: "Build", fee: 7000, agent: "agent", deadline: 10 }, "Agent");
    expect(agentCommits.status).toBe(403);
    expect(yield* agentCommits.json).toMatchObject({ ok: false, error: "/api/budgets/:id/commit is sent as Contractor" });

    const hired = yield* send({ type: "commit", job: 1, kind: "Build", fee: 7000, agent: "agent", deadline: 10 }, "Contractor");
    expect(hired.status).toBe(200);
    yield* hired.text;
    const overBudget = yield* send({ type: "commit", job: 2, kind: "Build", fee: 3001, agent: "agent", deadline: 10 }, "Contractor");
    expect(overBudget.status).toBe(409);
    yield* overBudget.text;
    for (const [step, by] of [[{ type: "passCheck", job: 1 }, "Contractor"], [{ type: "merge", job: 1 }, "Customer"], [{ type: "release", job: 1, tx: "0.0.1-1" }, "Contractor"]] as const) {
      const done = yield* send(step, by);
      expect(done.status).toBe(200);
      yield* done.text;
    }
    const again = yield* send({ type: "release", job: 1, tx: "0.0.1-2" }, "Contractor");
    expect(again.status).toBe(409);
    yield* again.text;
    const stopped = yield* send({ type: "stop" }, "Customer");
    expect(stopped.status).toBe(200);
    yield* stopped.text;

    const persisted = yield* HttpClient.get(`${base}/api/budgets/${id}`);
    expect(persisted.status).toBe(200);
    expect(yield* persisted.json).toMatchObject({
      id,
      budget: { status: "Stopped", customer: "customer", funded: 10000, uncommitted: 0, refunded: 3000, first: { status: "Paid", agent: "agent", fee: 7000 } },
      money: { buildCommitted: 0, buildPaid: 7000, writeCommitted: 0, writePaid: 0 },
    });
  }),
);

const Clocked = Schema.Struct({
  budget: Schema.Struct({ now: Schema.Number }),
  log: Schema.Array(Schema.Struct({ event: Schema.Struct({ type: Schema.String, days: Schema.optional(Schema.Number) }), by: Schema.String })),
});
const decodeClocked = Schema.decodeUnknownEffect(Clocked);
const tickDays = (snapshot: typeof Clocked.Type) =>
  snapshot.log.flatMap((sent) => (sent.event.type === "tick" ? [{ days: sent.event.days, by: sent.by }] : []));

test(
  `advances each budget's day from the clock, so a job past its deadline and grace expires (spec/index.md, "Time passes"; spec/index.md, "Anyone expires a hired job not released by its deadline and grace; a build job's fee is refunded to the customer")`,
  Effect.gen(function* () {
    const { url, senderTokens } = yield* stack;
    const base = url.replace(/\/$/, "");
    const id = `clock-${Date.now()}`;
    const send = ({ type, ...carried }: { type: string; [field: string]: unknown }, by: keyof typeof senderTokens) =>
      HttpClient.post(`${base}/api/budgets/${id}/${type}`, {
        body: HttpBody.jsonUnsafe(carried),
        headers: { authorization: `Bearer ${Redacted.value(senderTokens[by])}` },
      }).pipe(Effect.flatMap((response) => Effect.map(response.json, (body) => ({ status: response.status, body }))));
    const read = HttpClient.get(`${base}/api/budgets/${id}`).pipe(
      Effect.flatMap((response) => response.json),
      Effect.flatMap(decodeClocked),
    );

    const funded = yield* send({ type: "fund", amount: 10000, periodEnd: 4 }, "Customer");
    expect(funded).toMatchObject({ status: 200, body: { budget: { now: 0 } } });
    const hired = yield* send({ type: "commit", job: 1, kind: "Build", fee: 4000, agent: "agent", deadline: 2 }, "Contractor");
    expect(hired.status).toBe(200);
    const tooEarly = yield* send({ type: "expire", job: 1 }, "Customer");
    expect(tooEarly.status).toBe(409);

    yield* Effect.sleep("6500 millis");
    const pastGrace = yield* read;
    expect(pastGrace.budget.now).toBeGreaterThanOrEqual(6);
    expect(tickDays(pastGrace).slice(0, 2)).toEqual([{ days: 3, by: "Contractor" }, { days: 2, by: "Contractor" }]);

    const expired = yield* send({ type: "expire", job: 1 }, "Customer");
    expect(expired).toMatchObject({ status: 200, body: { ok: true, budget: { first: { status: "Expired" }, refunded: 4000 } } });
    const ended = yield* send({ type: "endPeriod" }, "Customer");
    expect(ended).toMatchObject({ status: 200, body: { ok: true, budget: { status: "Ended", uncommitted: 0, refunded: 10000 } } });
    const settled = yield* decodeClocked(ended.body);

    yield* Effect.sleep("1500 millis");
    const refused = yield* send({ type: "expire", job: 1 }, "Customer");
    expect(refused.status).toBe(409);
    const afterRefusal = yield* decodeClocked(refused.body);
    expect(afterRefusal.budget.now).toBeGreaterThan(settled.budget.now);

    yield* Effect.sleep("1500 millis");
    const later = yield* read;
    expect(later.budget.now).toBeGreaterThan(afterRefusal.budget.now);

    const ticks = tickDays(later);
    expect(ticks.every((tick) => tick.by === "Contractor" && (tick.days ?? 0) > 0)).toBe(true);
    expect(ticks.reduce((days, tick) => days + (tick.days ?? 0), 0)).toBe(later.budget.now);
  }),
);
