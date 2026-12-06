import { createHash, createHmac, generateKeyPairSync, verify } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { proto } from "@hiero-ledger/proto";
import { PrivateKey, TopicMessageSubmitTransaction, Transaction, TransferTransaction } from "@hiero-ledger/sdk-x402";
import { decodePaymentRequiredHeader, encodePaymentSignatureHeader } from "@x402/core/http";
import type { PaymentPayload, PaymentRequirements } from "@x402/core/types";
import { createClientHederaSigner } from "@x402/hedera";
import { id as topicOf } from "ethers";
import { ExactHederaScheme } from "@x402/hedera/exact/client";
import type { Providers } from "@alchemy.run/cloudflare/Providers";
import * as Test from "@alchemy.run/test/Vitest";
import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as HttpBody from "effect/http/HttpBody";
import * as HttpClient from "effect/http/HttpClient";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import { resolveStage, workerOnlyProviders } from "vibestack/alchemy";
import Stack from "../alchemy.run.ts";
import { installationToken } from "./github.ts";
import { type Budget, jobAt } from "../gen/index.ts";
import type { Message } from "../src/hedera/topic.vibe";
import { type Sent, replay } from "../src/ledger.ts";

const settlements: string[] = [];
const facilitator = createServer((request, response) => {
  let raw = "";
  request.on("data", (chunk) => (raw += chunk));
  request.on("end", () => {
    const reply = (body: unknown) => response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body));
    if (request.url === "/supported") {
      return reply({ kinds: [{ x402Version: 2, scheme: "exact", network: "hedera:testnet", extra: { feePayer: "0.0.7162784" } }], extensions: [], signers: {} });
    }
    const { paymentPayload } = JSON.parse(raw) as { paymentPayload: PaymentPayload };
    if (request.url === "/verify") return reply({ isValid: true });
    const transaction = `0.0.7162784@${1_800_000_000 + settlements.length}.000000001`;
    settlements.push(JSON.stringify(paymentPayload.payload));
    return reply({ success: true, transaction, network: "hedera:testnet" });
  });
});
await new Promise<void>((resolve) => facilitator.listen(0, "127.0.0.1", resolve));
process.env.FACILITATOR_URL = `http://127.0.0.1:${(facilitator.address() as AddressInfo).port}`;

const topic = {
  written: [] as { topic: string; payer: string; text: string }[],
  refused: [] as string[],
  refuseNextFor: undefined as string | undefined,
};
const grpcWeb = (bytes: Uint8Array) => {
  const frame = Buffer.alloc(5 + bytes.length);
  frame.writeUInt32BE(bytes.length, 1);
  frame.set(bytes, 5);
  return frame;
};
interface Paid {
  readonly transaction: string;
  readonly payer: string;
  readonly memo: string;
  readonly transfers: readonly { readonly token: string; readonly account: string; readonly amount: string; readonly approved: boolean }[];
}
const MIRROR_LAG_MS = 1_500;
const reachedConsensus = new Map<string, number>();
const ledger = new Map<string, Paid>();
const precheck = (code: proto.ResponseCodeEnum) => grpcWeb(proto.TransactionResponse.encode({ nodeTransactionPrecheckCode: code }).finish());
const consensusNode = createServer((request, response) => {
  const chunks: Buffer[] = [];
  request.on("data", (chunk: Buffer) => chunks.push(chunk));
  request.on("end", () => {
    response.writeHead(200, { "content-type": "application/grpc-web+proto", "grpc-status": "0" });
    if (request.url === "/proto.CryptoService/cryptoTransfer") {
      const submitted = Transaction.fromBytes(Buffer.concat(chunks).subarray(5));
      if (!(submitted instanceof TransferTransaction)) throw new Error(`not a transfer: ${submitted.constructor.name}`);
      const transaction = String(submitted.transactionId);
      if (ledger.has(transaction)) return response.end(precheck(proto.ResponseCodeEnum.DUPLICATE_TRANSACTION));
      const body = (submitted as unknown as { _makeTransactionBody(node: null): proto.ITransactionBody })._makeTransactionBody(null);
      const entity = (id: { shardNum?: unknown; realmNum?: unknown; accountNum?: unknown; tokenNum?: unknown } | null | undefined) =>
        `${String(id?.shardNum ?? 0)}.${String(id?.realmNum ?? 0)}.${String(id?.accountNum ?? id?.tokenNum ?? 0)}`;
      const transfers = (body.cryptoTransfer?.tokenTransfers ?? []).flatMap((list) =>
        (list.transfers ?? []).map((t) => ({ token: entity(list.token), account: entity(t.accountID), amount: String(t.amount), approved: t.isApproval ?? false })),
      );
      ledger.set(transaction, { transaction, payer: String(submitted.transactionId?.accountId), memo: submitted.transactionMemo, transfers });
      reachedConsensus.set(transaction, Date.now());
      return response.end(precheck(proto.ResponseCodeEnum.BUSY));
    }
    if (request.url === "/proto.ConsensusService/submitMessage") {
      const submitted = Transaction.fromBytes(Buffer.concat(chunks).subarray(5));
      if (!(submitted instanceof TopicMessageSubmitTransaction)) throw new Error(`not a topic message: ${submitted.constructor.name}`);
      const text = Buffer.from(submitted.getMessage() ?? []).toString("utf8");
      const refuse = topic.refuseNextFor !== undefined && text.includes(topic.refuseNextFor);
      if (refuse) {
        topic.refuseNextFor = undefined;
        topic.refused.push(text);
      } else {
        topic.written.push({ topic: String(submitted.topicId), payer: String(submitted.transactionId?.accountId), text });
      }
      const code = refuse ? proto.ResponseCodeEnum.INSUFFICIENT_PAYER_BALANCE : proto.ResponseCodeEnum.OK;
      return response.end(grpcWeb(proto.TransactionResponse.encode({ nodeTransactionPrecheckCode: code }).finish()));
    }
    if (request.url === "/proto.CryptoService/getTransactionReceipts") {
      const receipt = { header: { nodeTransactionPrecheckCode: proto.ResponseCodeEnum.OK }, receipt: { status: proto.ResponseCodeEnum.SUCCESS } };
      return response.end(grpcWeb(proto.Response.encode({ transactionGetReceipt: receipt }).finish()));
    }
    response.end();
  });
});
await new Promise<void>((resolve) => consensusNode.listen(0, "127.0.0.1", resolve));
process.env.HEDERA_NODE = `http://127.0.0.1:${(consensusNode.address() as AddressInfo).port}`;
process.env.HCS_TOPIC = "0.0.5005";
process.env.OPERATOR_ACCOUNT = "0.0.5006";
process.env.OPERATOR_KEY = PrivateKey.generateECDSA().toStringRaw();

const AGENT = "0.0.7777";
const UNASSOCIATED = "0.0.8888";
const CUSTOMER = "0.0.11716642";
process.env.CUSTOMER_ACCOUNT = CUSTOMER;
const CUSTOMER_EVM = `0x${"c1".repeat(20)}`;
const ESCROW = "0.0.6006";
process.env.ESCROW_CONTRACT = ESCROW;
const FUNDED = topicOf("Funded(bytes32,address,uint64,uint64)");
const UNITS_PER_CENT = 10_000n;

const mirrorId = (transaction: string) => transaction.replace("@", "-").replace(/\.(\d+)$/, (_, nanos: string) => `-${nanos.padStart(9, "0")}`);
const hashOf = (budget: string) => createHash("sha256").update(budget).digest("hex");
const word = (value: bigint) => value.toString(16).padStart(64, "0");

const escrowCalls = new Map<string, unknown>();
let escrowTransactions = 0;
const escrowTransaction = () => `${CUSTOMER}@${1_900_000_000 + escrowTransactions++}.000000001`;
const fundInEscrow = ({
  budget,
  units,
  periodEnd,
  contract = ESCROW,
  funds = hashOf(budget),
  transaction = escrowTransaction(),
}: { budget: string; units: bigint; periodEnd: number; contract?: string; funds?: string; transaction?: string }) => {
  const topics = [FUNDED, `0x${funds}`, `0x${"0".repeat(24)}${CUSTOMER_EVM.slice(2)}`];
  const logs = [{ contract_id: contract, address: `0x${"0".repeat(36)}1776`, topics, data: `0x${word(units)}${word(BigInt(periodEnd))}` }];
  escrowCalls.set(mirrorId(transaction), { contract_id: contract, result: "SUCCESS", logs });
  return transaction;
};

const mirrorNode = createServer((request, response) => {
  const reply = (status: number, body: unknown) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
  const url = new URL(request.url ?? "/", "http://mirror");
  const contractCall = /^\/api\/v1\/contracts\/results\/([\d.-]+)$/.exec(url.pathname);
  if (contractCall) return escrowCalls.has(contractCall[1]) ? reply(200, escrowCalls.get(contractCall[1])) : reply(404, {});
  if (url.pathname === `/api/v1/accounts/${CUSTOMER_EVM}`) return reply(200, { account: CUSTOMER, evm_address: CUSTOMER_EVM });
  const account = /^\/api\/v1\/accounts\/([\d.]+)(\/tokens)?$/.exec(url.pathname);
  if (account?.[2]) return reply(200, { tokens: account[1] === AGENT ? [{ token_id: "0.0.429274" }] : [] });
  if (account) return reply(200, { max_automatic_token_associations: 0 });
  if (url.pathname === "/api/v1/blocks") return reply(200, { blocks: [{ timestamp: { to: String(Date.now() / 1000) } }] });
  const paid = [...ledger.values()].find(
    ({ transaction }) => url.pathname === `/api/v1/transactions/${mirrorId(transaction)}` && Date.now() - reachedConsensus.get(transaction)! > MIRROR_LAG_MS,
  );
  if (paid === undefined) return reply(404, {});
  const token_transfers = paid.transfers.map(({ token, account, amount }) => ({ token_id: token, account, amount: Number(amount) }));
  return reply(200, { transactions: [{ nonce: 0, scheduled: false, result: "SUCCESS", token_transfers }] });
});
await new Promise<void>((resolve) => mirrorNode.listen(0, "127.0.0.1", resolve));
process.env.MIRROR_NODE = `http://127.0.0.1:${(mirrorNode.address() as AddressInfo).port}`;

const pay = async (requirements: PaymentRequirements, payer: string, amount = requirements.amount): Promise<string> => {
  const signer = createClientHederaSigner(payer, PrivateKey.generateECDSA());
  const { payload } = await new ExactHederaScheme(signer).createPaymentPayload(2, { ...requirements, amount });
  return encodePaymentSignatureHeader({ x402Version: 2, accepted: requirements, payload } as PaymentPayload);
};

const stage = resolveStage({ mode: "test", cwd: path.resolve(import.meta.dirname, "..") }).stage;
const providers = await workerOnlyProviders<Providers>({ from: import.meta.url });

const { test, beforeAll, afterAll, deploy, destroy } = Test.make({
  providers,
  dev: true,
  sidecar: false,
  stage,
});

const WEBHOOK_SECRET = "the App's webhook secret";
process.env.GITHUB_WEBHOOK_SECRET = WEBHOOK_SECRET;

const stack = beforeAll(deploy(Stack));
afterAll(destroy(Stack));
afterAll(Effect.sync(() => void facilitator.close()));
afterAll(Effect.sync(() => void consensusNode.close()));
afterAll(Effect.sync(() => void mirrorNode.close()));

const fund = (base: string, budget: string, body: unknown, headers: Record<string, string> = {}) =>
  HttpClient.post(`${base}/api/budgets/${budget}/fund`, { body: HttpBody.jsonUnsafe(body), headers }).pipe(
    Effect.flatMap((response) => Effect.map(response.json, (json) => ({ status: response.status, body: json }))),
  );

test(
  'takes the retainer over x402, once, and only from the budget\'s customer, hires its one starter job before any funding, and pays it once it is merged, once, from MultiAgency\'s account through the allowance, to an agent that can hold USDC (spec/index.md, "Story: Pay the retainer"; spec/index.md, "A budget has at most one starter job"; spec/index.md, "Only the Contractor releases the fee of a job whose check passed and which the customer merged, once, before it expires, under a transaction id not used before on the budget")',
  Effect.gen(function* () {
    const { url, bearerTokens } = yield* stack;
    const id = `acme-app-${Date.now()}`;
    const retain = `${url.replace(/\/$/, "")}/api/budgets/${id}/retain`;
    const post = (headers: Record<string, string> = {}) => HttpClient.post(retain, { body: HttpBody.jsonUnsafe({}), headers });

    const unpaid = yield* post();
    expect(unpaid.status).toBe(402);
    const [requirements] = decodePaymentRequiredHeader(unpaid.headers["payment-required"]).accepts;
    yield* unpaid.text;
    expect(requirements).toMatchObject({ network: "hedera:testnet", asset: "0.0.429274", amount: "8000000", payTo: "0.0.11716572" });

    const customer = CUSTOMER;
    const payment = yield* Effect.promise(() => pay(requirements, customer));
    const paid = yield* post({ "payment-signature": payment });
    expect(paid.status).toBe(200);
    const body = (yield* paid.json) as { budget: { customer: string; retainer: number }; transaction: string };
    expect(body.budget).toMatchObject({ customer, retainer: 800 });
    expect(settlements).toHaveLength(1);

    const again = yield* post({ "payment-signature": payment });
    expect(again.status).toBe(200);
    expect(yield* again.json).toEqual(body);
    expect(settlements).toHaveLength(1);

    const stranger = yield* Effect.promise(() => pay(requirements, "0.0.9999999"));
    const refused = yield* post({ "payment-signature": stranger });
    expect(refused.status).toBe(409);
    yield* refused.text;
    expect(settlements).toHaveLength(1);

    const short = yield* Effect.promise(() => pay(requirements, customer, "1000000"));
    const underpaid = yield* post({ "payment-signature": short });
    expect(underpaid.status).toBe(400);
    yield* underpaid.text;
    expect(settlements).toHaveLength(1);

    const elsewhere = yield* HttpClient.post(retain.replace("acme-app-", "other-app-"), {
      body: HttpBody.jsonUnsafe({}),
      headers: { "payment-signature": payment },
    });
    expect(elsewhere.status).toBe(409);
    yield* elsewhere.text;
    expect(settlements).toHaveLength(1);

    const today = (yield* (yield* HttpClient.get(retain.replace(/\/retain$/, ""))).json) as { budget: { now: number } };
    const hire = (job: number) =>
      HttpClient.post(retain.replace(/retain$/, "commit"), {
        body: HttpBody.jsonUnsafe({ job, kind: "Starter", fee: 100, agent: AGENT, deadline: today.budget.now + 7 }),
        headers: { authorization: `Bearer ${Redacted.value(bearerTokens.Contractor)}` },
      });
    const starter = yield* hire(1);
    expect(starter.status).toBe(200);
    expect(yield* starter.json).toMatchObject({
      budget: { status: "Unfunded", retainer: 800, hired: [1], jobs: { 1: { kind: "Starter", status: "Committed", fee: 100 } }, buildCommitted: 0, buildPaid: 0, ownCommitted: 100, ownPaid: 0 },
    });
    const second = yield* hire(2);
    expect(second.status).toBe(409);
    yield* second.text;

    const step = (budget: string, type: string, body: unknown, by: "Contractor" | "Customer") =>
      HttpClient.post(`${url.replace(/\/$/, "")}/api/budgets/${budget}/${type}`, {
        body: HttpBody.jsonUnsafe(body),
        headers: { authorization: `Bearer ${Redacted.value(bearerTokens[by])}` },
      }).pipe(Effect.flatMap((answer) => Effect.map(answer.json, (json) => ({ status: answer.status, json }))));
    const checkAndMerge = (budget: string) =>
      Effect.gen(function* () {
        expect((yield* step(budget, "passCheck", { job: 1 }, "Contractor")).status).toBe(200);
        expect((yield* step(budget, "merge", { job: 1 }, "Customer")).status).toBe(200);
      });
    const read = (budget: string) =>
      HttpClient.get(`${url.replace(/\/$/, "")}/api/budgets/${budget}`).pipe(
        Effect.flatMap((answer) => answer.json),
        Effect.map((json) => json as unknown as { budget: Budget }),
      );
    const paidTo = (account: string) => [...ledger.values()].filter(({ transfers }) => transfers.some((t) => t.account === account));

    yield* checkAndMerge(id);
    expect((yield* step(id, "release", { job: 1, tx: "0.0.1@1.1" }, "Contractor")).status).toBe(404);
    const released = yield* read(id).pipe(
      Effect.filterOrFail((snapshot) => jobAt(snapshot.budget, 1).status === "Paid", () => new Error("the starter job is not paid yet")),
      Effect.retry({ schedule: Schedule.spaced("200 millis"), times: 50 }),
    );
    expect(released.budget.ownPaid).toBe(100);
    expect(paidTo(AGENT)).toEqual([
      {
        transaction: jobAt(released.budget, 1).tx,
        payer: "0.0.5006",
        memo: "Smart Contractor Starter job 1",
        transfers: [
          { token: "0.0.429274", account: AGENT, amount: "1000000", approved: false },
          { token: "0.0.429274", account: "0.0.11716572", amount: "-1000000", approved: true },
        ],
      },
    ]);

    const other = `acme-tool-${Date.now()}`;
    const otherPayment = yield* Effect.promise(() => pay(requirements, customer));
    const otherRetained = yield* HttpClient.post(`${url.replace(/\/$/, "")}/api/budgets/${other}/retain`, {
      body: HttpBody.jsonUnsafe({}),
      headers: { "payment-signature": otherPayment },
    });
    expect(otherRetained.status).toBe(200);
    yield* otherRetained.text;
    const otherDay = (yield* read(other)).budget.now;
    expect((yield* step(other, "commit", { job: 1, kind: "Starter", fee: 100, agent: UNASSOCIATED, deadline: otherDay + 7 }, "Contractor")).status).toBe(200);
    yield* checkAndMerge(other);
    yield* Effect.sleep("1500 millis");
    expect(jobAt((yield* read(other)).budget, 1)).toMatchObject({ status: "Committed", passed: true, merged: true, tx: "" });
    expect(paidTo(UNASSOCIATED)).toEqual([]);
  }),
);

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
  `funds a budget only from the escrow's confirmed Funded event, once, then persists it to a merged build job, at cost, in SQLite DO, and writes each event it accepted to the HCS topic once, under the budget's hash, after a write that failed (spec/index.md, "Story: Fund a budget"; spec/index.md, "Story: Trust the money")`,
  Effect.gen(function* () {
    const { url, bearerTokens } = yield* stack;
    const base = url.replace(/\/$/, "");
    const id = `acme-private-repo-2026-49-${Date.now()}`;
    topic.refuseNextFor = createHash("sha256").update(id).digest("hex");

    const post = (step: string, body: unknown, headers: Record<string, string> = {}) =>
      HttpClient.post(`${base}/api/budgets/${id}/${step}`, { body: HttpBody.jsonUnsafe(body), headers });
    const send = ({ type, ...carried }: { type: string; [field: string]: unknown }, by: keyof typeof bearerTokens) =>
      post(type, carried, { authorization: `Bearer ${Redacted.value(bearerTokens[by])}` });

    const unsigned = yield* post("stop", {});
    expect(unsigned.status).toBe(401);
    yield* unsigned.text;
    const forged = yield* post("stop", {}, { authorization: "Bearer forged" });
    expect(forged.status).toBe(401);
    yield* forged.text;
    const noRoute = yield* send({ type: "pay" }, "Contractor");
    expect(noRoute.status).toBe(404);
    yield* noRoute.text;
    const otherMethod = yield* HttpClient.get(`${base}/api/budgets/${id}/fund`);
    expect(otherMethod.status).toBe(405);
    yield* otherMethod.text;
    const bodySender = yield* post("stop", { by: "Customer" }, { authorization: `Bearer ${Redacted.value(bearerTokens.Customer)}` });
    expect(bodySender.status).toBe(400);
    expect(yield* bodySender.json).toMatchObject({ ok: false, error: "the sender comes from sign-in, not from the body" });
    const bodyPerson = yield* send({ type: "stop", who: "agent" }, "Customer");
    expect(bodyPerson.status).toBe(400);
    yield* bodyPerson.text;

    const units = 10000n * UNITS_PER_CENT;
    const periodEnd = Math.floor(Date.now() / 1000) + 31;
    const claimed = yield* fund(base, id, { amount: 10000, periodEnd: 30 }, { authorization: `Bearer ${Redacted.value(bearerTokens.Customer)}` });
    const elsewhere = yield* fund(base, id, { transaction: fundInEscrow({ budget: id, units, periodEnd, contract: "0.0.6007" }) });
    const otherBudget = yield* fund(base, id, { transaction: fundInEscrow({ budget: id, units, periodEnd, funds: hashOf(`${id}-other`) }) });
    const partCent = yield* fund(base, id, { transaction: fundInEscrow({ budget: id, units: units + 1n, periodEnd }) });
    const transaction = escrowTransaction();
    const unconfirmed = yield* fund(base, id, { transaction });
    expect([claimed, elsewhere, otherBudget, partCent, unconfirmed].map(({ status }) => status)).toEqual([400, 400, 400, 400, 503]);
    expect(unconfirmed.body).toMatchObject({ error: "funding_unconfirmed" });
    expect(yield* (yield* HttpClient.get(`${base}/api/budgets/${id}`)).json).toMatchObject({ budget: { status: "Unfunded" }, log: [] });

    fundInEscrow({ budget: id, units, periodEnd, transaction });
    const before = Date.now();
    const funded = yield* fund(base, id, { transaction });
    const after = Date.now();
    expect(funded.status).toBe(200);
    const fundedBody = funded.body as unknown as { transaction: string; budget: Budget; log: Sent[] };
    expect(fundedBody).toMatchObject({ ok: true, transaction, budget: { status: "Active", customer: CUSTOMER, funded: 10000, uncommitted: 10000 } });
    expect(fundedBody.log).toEqual([{ event: { type: "fund", amount: 10000, periodEnd: fundedBody.budget.periodEnd, who: CUSTOMER }, by: "Customer" }]);
    expect(fundedBody.budget.periodEnd).toBeGreaterThanOrEqual(Math.floor((periodEnd * 1000 - after) / 1000));
    expect(fundedBody.budget.periodEnd).toBeLessThanOrEqual(Math.floor((periodEnd * 1000 - before) / 1000));
    expect(yield* fund(base, id, { transaction })).toEqual(funded);
    const twice = yield* fund(base, id, { transaction: fundInEscrow({ budget: id, units, periodEnd }) });
    expect(twice).toMatchObject({ status: 409, body: { ok: false, budget: { funded: 10000 } } });
    expect((twice.body as unknown as { log: Sent[] }).log.filter(({ event }) => event.type !== "tick")).toEqual(fundedBody.log);

    const agentCommits = yield* send({ type: "commit", job: 1, kind: "Build", fee: 7000, agent: "agent", deadline: 10 }, "Agent");
    expect(agentCommits.status).toBe(403);
    expect(yield* agentCommits.json).toMatchObject({ ok: false, error: "/api/budgets/:id/commit is sent as Contractor" });

    const hired = yield* send({ type: "commit", job: 1, kind: "Build", fee: 7000, agent: "agent", deadline: 10 }, "Contractor");
    expect(hired.status).toBe(200);
    yield* hired.text;
    const overBudget = yield* send({ type: "commit", job: 2, kind: "Build", fee: 3001, agent: "agent", deadline: 10 }, "Contractor");
    expect(overBudget.status).toBe(409);
    yield* overBudget.text;
    for (const [step, by] of [[{ type: "passCheck", job: 1 }, "Contractor"], [{ type: "merge", job: 1 }, "Customer"]] as const) {
      const done = yield* send(step, by);
      expect(done.status).toBe(200);
      yield* done.text;
    }
    const released = yield* send({ type: "release", job: 1, tx: "0.0.1-1" }, "Contractor");
    expect(released.status).toBe(404);
    yield* released.text;
    const stopped = yield* send({ type: "stop" }, "Customer");
    expect(stopped.status).toBe(200);
    yield* stopped.text;

    const persisted = yield* HttpClient.get(`${base}/api/budgets/${id}`);
    expect(persisted.status).toBe(200);
    const body: unknown = yield* persisted.json;
    expect(body).toMatchObject({
      id,
      budget: { status: "Stopped", customer: CUSTOMER, funded: 10000, uncommitted: 0, refunded: 3000,
        jobs: { 1: { status: "Committed", agent: "agent", fee: 7000, passed: true, merged: true } }, buildCommitted: 7000, buildPaid: 0, ownCommitted: 0, ownPaid: 0,
      },
    });
    const snapshot = body as { budget: Budget; log: Sent[] };

    const hashed = createHash("sha256").update(id).digest("hex");
    const onTopic = yield* Effect.sync(() => topic.written.filter(({ text }) => text.includes(hashed))).pipe(
      Effect.filterOrFail((written) => written.length >= snapshot.log.length, () => new Error("the topic does not hold the log yet")),
      Effect.retry({ schedule: Schedule.spaced("200 millis"), times: 50 }),
    );
    expect(topic.refused.filter((text) => text.includes(hashed))).toHaveLength(1);
    expect(onTopic.every((message) => message.topic === "0.0.5005" && message.payer === "0.0.5006" && !message.text.includes("private-repo"))).toBe(true);
    const messages = onTopic.map(({ text }) => JSON.parse(text) as Message);
    expect(messages.map(({ seq }) => seq)).toEqual(messages.map((_, index) => index + 1));
    const replayed = messages.slice(0, snapshot.log.length).map(({ event, by }) => ({ event, by }) as Sent);
    expect(messages[0]).toEqual({ v: 1, budget: hashed, seq: 1, event: snapshot.log[0].event, by: "Customer" });
    expect(replayed).toEqual(snapshot.log);
    expect(replay(replayed)).toEqual(snapshot.budget);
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
    const { url, bearerTokens } = yield* stack;
    const base = url.replace(/\/$/, "");
    const id = `clock-${Date.now()}`;
    const send = ({ type, ...carried }: { type: string; [field: string]: unknown }, by: keyof typeof bearerTokens) =>
      HttpClient.post(`${base}/api/budgets/${id}/${type}`, {
        body: HttpBody.jsonUnsafe(carried),
        headers: { authorization: `Bearer ${Redacted.value(bearerTokens[by])}` },
      }).pipe(Effect.flatMap((response) => Effect.map(response.json, (body) => ({ status: response.status, body }))));
    const read = HttpClient.get(`${base}/api/budgets/${id}`).pipe(
      Effect.flatMap((response) => response.json),
      Effect.flatMap(decodeClocked),
    );

    yield* Effect.sleep(`${1000 - (Date.now() % 1000)} millis`);
    const periodEnd = Math.floor(Date.now() / 1000) + 5;
    const before = Date.now();
    const funded = yield* fund(base, id, { transaction: fundInEscrow({ budget: id, units: 10000n * UNITS_PER_CENT, periodEnd }) });
    const after = Date.now();
    expect(funded).toMatchObject({ status: 200, body: { budget: { now: 0 } } });
    const endDay = (funded.body as { budget: { periodEnd: number } }).budget.periodEnd;
    const dayAt = (accepted: number) => Math.floor((periodEnd * 1000 - accepted) / 1000);
    expect(endDay).toBeGreaterThanOrEqual(dayAt(after));
    expect(endDay).toBeLessThanOrEqual(dayAt(before));
    expect(endDay).toBeGreaterThanOrEqual(3);
    const hired = yield* send({ type: "commit", job: 1, kind: "Build", fee: 4000, agent: "agent", deadline: 2 }, "Contractor");
    expect(hired.status).toBe(200);
    const tooEarly = yield* send({ type: "expire", job: 1 }, "Customer");
    expect(tooEarly.status).toBe(409);

    yield* Effect.sleep("6500 millis");
    const pastGrace = yield* read;
    expect(pastGrace.budget.now).toBeGreaterThanOrEqual(6);
    expect(tickDays(pastGrace).slice(0, 2)).toEqual([{ days: 3, by: "Contractor" }, { days: Math.min(endDay + 1, 6) - 3, by: "Contractor" }]);

    const expired = yield* send({ type: "expire", job: 1 }, "Customer");
    expect(expired).toMatchObject({ status: 200, body: { ok: true, budget: { jobs: { 1: { status: "Expired" } }, refunded: 4000 } } });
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

const hmac = (secret: string, body: string) => `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;

test(
  "refuses a webhook GitHub did not sign, records which repositories each installation of the App grants, as its signed deliveries say, follows a repository renamed, transferred, made private or public, or deleted, and never confirms a private repository to anyone who asks",
  Effect.gen(function* () {
    const { url } = yield* stack;
    const base = url.replace(/\/$/, "");
    const owner = `acme-${Date.now()}`;
    const installation = Date.now();
    const deliver = (event: string, payload: unknown, signature = hmac(WEBHOOK_SECRET, JSON.stringify(payload))) =>
      HttpClient.post(`${base}/api/github/webhook`, {
        body: HttpBody.text(JSON.stringify(payload), "application/json"),
        headers: { "x-github-event": event, ...(signature === "" ? {} : { "x-hub-signature-256": signature }) },
      }).pipe(Effect.flatMap((response) => Effect.map(response.json, (body) => ({ status: response.status, body }))));
    const answer = (slug: string) => HttpClient.get(`${base}/api/github/repos/${slug}`).pipe(Effect.flatMap((response) => response.json));
    const installed = (name: string) => answer(`${owner}/${name}`).pipe(Effect.map((body) => (body as { installed: boolean }).installed));
    const repo = (id: number, name: string, secret = false) => ({ id, full_name: `${owner}/${name}`, private: secret });
    const at = { installation: { id: installation, account: { login: owner } } };
    const unmarked = { id: 6, full_name: `${owner}/unmarked` };
    const created = { action: "created", ...at, repositories: [repo(1, "Widgets"), repo(2, "gadgets"), repo(5, "secret", true), unmarked] };
    const move = (action: string, repository: unknown) => deliver("repository", { action, repository, ...at });

    expect(yield* HttpClient.get(`${base}/api/github/repos/${owner}/widgets`).pipe(Effect.flatMap((response) => response.json))).toEqual({
      repository: `${owner}/widgets`,
      installed: false,
      install: "https://github.com/apps/general-contractor/installations/new",
    });
    expect(yield* deliver("installation", created, "")).toMatchObject({ status: 401, body: { ok: false } });
    expect((yield* deliver("installation", created, hmac("a guessed secret", JSON.stringify(created)))).status).toBe(401);
    expect((yield* deliver("installation", created, hmac(WEBHOOK_SECRET, JSON.stringify({ ...created, repositories: [] })))).status).toBe(401);
    expect((yield* deliver("installation", created, "sha256=zz")).status).toBe(401);
    expect(yield* installed("widgets")).toBe(false);

    expect(yield* deliver("installation", created)).toEqual({ status: 200, body: { ok: true, applied: true } });
    expect([yield* installed("widgets"), yield* installed("Gadgets")]).toEqual([true, true]);
    expect(yield* deliver("installation", created)).toEqual({ status: 200, body: { ok: true, applied: false } });
    const unknown = (slug: string) => ({ repository: slug, installed: false, install: "https://github.com/apps/general-contractor/installations/new" });
    expect([yield* answer(`${owner}/secret`), yield* answer(`${owner}/unmarked`), yield* answer(`${owner}/nothing`)]).toEqual([
      unknown(`${owner}/secret`),
      unknown(`${owner}/unmarked`),
      unknown(`${owner}/nothing`),
    ]);

    const removed = { action: "removed", ...at, repositories_added: [], repositories_removed: [repo(2, "gadgets")] };
    expect((yield* deliver("installation_repositories", removed)).status).toBe(200);
    const added = { action: "added", ...at, repositories_added: [repo(3, "gizmos")], repositories_removed: [] };
    expect((yield* deliver("installation_repositories", added)).status).toBe(200);
    expect([yield* installed("widgets"), yield* installed("gadgets"), yield* installed("gizmos")]).toEqual([true, false, true]);

    expect((yield* deliver("installation", { action: "suspend", ...at })).status).toBe(200);
    expect(yield* installed("widgets")).toBe(false);
    expect((yield* deliver("installation", { action: "unsuspend", ...at })).status).toBe(200);
    expect(yield* installed("widgets")).toBe(true);

    expect((yield* move("privatized", repo(1, "widgets", true))).status).toBe(200);
    expect(yield* installed("widgets")).toBe(false);
    expect((yield* move("publicized", repo(1, "widgets"))).status).toBe(200);
    expect((yield* move("publicized", repo(5, "secret"))).status).toBe(200);
    expect([yield* installed("widgets"), yield* installed("secret")]).toEqual([true, true]);
    expect((yield* move("renamed", repo(3, "doohickeys"))).status).toBe(200);
    expect([yield* installed("gizmos"), yield* installed("doohickeys")]).toEqual([false, true]);
    const elsewhere = `${owner}-moved/widgets`;
    expect((yield* move("transferred", { id: 1, full_name: elsewhere, private: false })).status).toBe(200);
    expect([yield* installed("widgets"), (yield* answer(elsewhere)) as unknown]).toEqual([false, { ...unknown(elsewhere), installed: true }]);
    expect((yield* move("renamed", repo(99, "stranger"))).status).toBe(200);
    expect(yield* installed("stranger")).toBe(false);
    const regranted = { action: "added", ...at, repositories_added: [repo(7, "gizmos")], repositories_removed: [] };
    expect((yield* deliver("installation_repositories", regranted)).status).toBe(200);
    expect((yield* move("renamed", repo(3, "gizmos"))).status).toBe(200);
    expect([yield* installed("gizmos"), yield* installed("doohickeys")]).toEqual([true, false]);
    expect((yield* move("deleted", repo(3, "gizmos"))).status).toBe(200);
    expect(yield* installed("gizmos")).toBe(false);
    expect(yield* move("edited", repo(5, "secret"))).toEqual({ status: 202, body: { ok: true, ignored: "repository.edited" } });
    expect((yield* move("renamed", { id: 5, full_name: "../escape", private: false })).status).toBe(400);

    expect((yield* deliver("installation", { action: "deleted", ...at })).status).toBe(200);
    expect([yield* answer(elsewhere), yield* installed("secret")]).toEqual([unknown(elsewhere), false]);
    expect(yield* deliver("installation", created)).toEqual({ status: 200, body: { ok: true, applied: false } });
    expect(yield* installed("widgets")).toBe(false);

    expect(yield* deliver("ping", { zen: "Keep it logically awesome." })).toEqual({ status: 202, body: { ok: true, ignored: "ping" } });
    expect((yield* deliver("installation", { action: "created", repositories: [] })).status).toBe(400);
    expect((yield* deliver("installation", { action: "created", ...at, repositories: [{ id: 4, full_name: "../escape" }] })).status).toBe(400);
    const badPath = yield* HttpClient.get(`${base}/api/github/repos/bad_owner/widgets`);
    expect(badPath.status).toBe(400);
    yield* badPath.text;
    const getHook = yield* HttpClient.get(`${base}/api/github/webhook`);
    expect(getHook.status).toBe(405);
    yield* getHook.text;
  }),
);

test(
  'reads merges and checks only from signed pull request, check suite and status deliveries: a pull request closed without merging, or merged by a user who linked no account, records nothing, and a commit no merge waits on reads nothing (spec/work/index.md, "Story: Read merges and checks")',
  Effect.gen(function* () {
    const { url } = yield* stack;
    const base = url.replace(/\/$/, "");
    const deliver = (event: string, payload: unknown, signature = hmac(WEBHOOK_SECRET, JSON.stringify(payload))) =>
      HttpClient.post(`${base}/api/github/webhook`, {
        body: HttpBody.text(JSON.stringify(payload), "application/json"),
        headers: { "x-github-event": event, "x-hub-signature-256": signature },
      }).pipe(Effect.flatMap((response) => Effect.map(response.json, (body) => ({ status: response.status, body }))));
    const budget = `merges-${Date.now()}`;
    const at = { installation: { id: 4242 }, repository: { id: 7, full_name: `acme-${Date.now()}/widgets`, private: false, default_branch: "main" } };
    const head = "a".repeat(40);
    const pull = (merged: boolean, extra: Record<string, unknown> = {}) => ({
      action: "closed",
      ...at,
      pull_request: { number: 12, merged, merged_by: merged ? { id: 501, login: "ana" } : null, head: { sha: head }, base: { ref: "main" }, body: `Closes #8. Contractor budget ${budget} job 1`, ...extra },
    });

    expect((yield* deliver("pull_request", pull(true), hmac("a guessed secret", JSON.stringify(pull(true))))).status).toBe(401);
    expect(yield* deliver("pull_request", { ...pull(true), action: "opened" })).toEqual({ status: 202, body: { ok: true, ignored: "pull_request.opened" } });
    expect(yield* deliver("pull_request", pull(false))).toEqual({ status: 202, body: { ok: true, ignored: "pull_request.closed without a merge" } });
    expect(yield* deliver("pull_request", pull(true))).toEqual({ status: 200, body: { ok: true, merged: [], passed: [], unlinked: 501 } });
    expect((yield* deliver("pull_request", pull(true, { merged_by: null }))).status).toBe(400);
    expect((yield* deliver("pull_request", pull(true, { head: { sha: "not-a-commit" } }))).status).toBe(400);
    expect((yield* deliver("pull_request", pull(true, { base: { ref: "" } }))).status).toBe(400);
    expect((yield* deliver("pull_request", { ...pull(true), repository: { id: 7, full_name: at.repository.full_name, private: false } })).status).toBe(400);

    expect(yield* deliver("check_suite", { action: "completed", ...at, check_suite: { head_sha: head } })).toEqual({ status: 200, body: { ok: true, passed: [] } });
    expect(yield* deliver("check_suite", { action: "requested", ...at, check_suite: { head_sha: head } })).toEqual({
      status: 202,
      body: { ok: true, ignored: "check_suite.requested" },
    });
    expect((yield* deliver("check_suite", { action: "completed", ...at, check_suite: {} })).status).toBe(400);
    expect(yield* deliver("status", { ...at, sha: head, state: "success", context: "ci" })).toEqual({ status: 200, body: { ok: true, passed: [] } });
    expect((yield* deliver("status", { ...at, sha: "HEAD", state: "success" })).status).toBe(400);
    expect((yield* deliver("status", { sha: head, state: "success" })).status).toBe(400);

    const read = yield* HttpClient.get(`${base}/api/budgets/${budget}`).pipe(Effect.flatMap((response) => response.json));
    expect((read as { log: unknown[] }).log).toEqual([]);
  }),
);

test(
  "mints an installation token with the App's JWT, signed by its private key in GitHub's PKCS#1 form or PKCS#8, with real or escaped newlines",
  Effect.promise(async () => {
    const app = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const other = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const exchanged: { installation: string; iss: unknown; lifetime: number }[] = [];
    const github = createServer((request, response) => {
      const [header, payload, signature] = (request.headers.authorization ?? "").replace(/^Bearer /, "").split(".");
      const installationPath = /^\/app\/installations\/(\d+)\/access_tokens$/.exec(request.url ?? "");
      const signed =
        header !== undefined &&
        payload !== undefined &&
        signature !== undefined &&
        verify("sha256", Buffer.from(`${header}.${payload}`), app.publicKey, Buffer.from(signature, "base64url"));
      if (request.method !== "POST" || installationPath === null || !signed) return response.writeHead(401).end("{}");
      const claims = JSON.parse(Buffer.from(payload, "base64url").toString()) as { iss: unknown; iat: number; exp: number };
      exchanged.push({ installation: installationPath[1] ?? "", iss: claims.iss, lifetime: claims.exp - claims.iat });
      response.writeHead(201, { "content-type": "application/json" }).end(JSON.stringify({ token: "ghs_installation", expires_at: "2026-12-05T13:00:00Z" }));
    });
    await new Promise<void>((resolve) => github.listen(0, "127.0.0.1", resolve));
    const env = (key: string | undefined) => ({
      GITHUB_APP_ID: "6062487",
      GITHUB_APP_SLUG: "general-contractor",
      GITHUB_API: `http://127.0.0.1:${(github.address() as AddressInfo).port}`,
      ...(key === undefined ? {} : { GITHUB_APP_PRIVATE_KEY: key }),
    });
    try {
      const token = { kind: "token", token: "ghs_installation", expiresAt: "2026-12-05T13:00:00Z" };
      expect(await installationToken(env(app.privateKey.export({ type: "pkcs1", format: "pem" }).toString()), 42)).toEqual(token);
      expect(await installationToken(env(app.privateKey.export({ type: "pkcs8", format: "pem" }).toString().replace(/\n/g, "\\n")), 43)).toEqual(token);
      expect(await installationToken(env(other.privateKey.export({ type: "pkcs1", format: "pem" }).toString()), 44)).toEqual({ kind: "refused", status: 401 });
      expect(await installationToken(env(undefined), 45)).toEqual({ kind: "unconfigured" });
      expect(exchanged).toEqual([
        { installation: "42", iss: 6062487, lifetime: 600 },
        { installation: "43", iss: 6062487, lifetime: 600 },
      ]);
    } finally {
      github.close();
    }
  }),
);
