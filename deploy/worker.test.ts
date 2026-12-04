import path from "node:path";
import type { Providers } from "@alchemy.run/cloudflare/Providers";
import * as Test from "@alchemy.run/test/Vitest";
import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as HttpBody from "effect/http/HttpBody";
import * as HttpClient from "effect/http/HttpClient";
import * as Redacted from "effect/Redacted";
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
  "serves the landing page, the link page, the docs, llms.txt and the health check with security headers in local workerd",
  Effect.gen(function* () {
    const { url } = yield* stack;
    expect(url).toMatch(/^http:\/\/(?:localhost|127\.0\.0\.1):/);
    const page = yield* HttpClient.get(url);
    expect(page.status).toBe(200);
    expect(page.headers["x-content-type-options"]).toBe("nosniff");
    expect(page.headers["x-frame-options"]).toBe("DENY");
    expect(yield* page.text).toContain("Smart Contractor");
    const link = yield* HttpClient.get(`${url}/link`);
    expect(link.status).toBe(200);
    expect(yield* link.text).toContain("Link GitHub to Hedera");
    const docs = yield* HttpClient.get(`${url}/docs`);
    expect(docs.status).toBe(200);
    expect(yield* docs.text).toContain("Docs · Smart Contractor");
    const llms = yield* HttpClient.get(`${url}/llms.txt`);
    expect(llms.status).toBe(200);
    expect(llms.headers["content-type"]).toContain("text/plain");
    expect(yield* llms.text).toContain("POST /api/budgets/:id/retain");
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
