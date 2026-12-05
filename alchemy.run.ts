import type { Providers } from "@alchemy.run/cloudflare/Providers";
import * as Workers from "@alchemy.run/cloudflare/Workers";
import * as Alchemy from "alchemy";
import * as Output from "alchemy/Output";
import type { State } from "alchemy/State/State";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpBody from "effect/http/HttpBody";
import * as HttpClient from "effect/http/HttpClient";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import {
  assertStageGuard,
  resolveAlchemyStateLayer,
  resolveStage,
  workerOnlyProviders,
} from "vibestack/alchemy";
import type { BudgetDO, PaymentsDO } from "./deploy/worker.ts";

const FACILITATORS = {
  "hedera:testnet": "https://api.testnet.blocky402.com",
  "hedera:mainnet": "https://api.blocky402.com",
} as const;

const network = (process.env.HEDERA_NETWORK ?? "hedera:testnet") as keyof typeof FACILITATORS;

const BearerTokens = Effect.all({
  Customer: Alchemy.makeRandom("CustomerToken"),
  Contractor: Alchemy.makeRandom("ContractorToken"),
  Agent: Alchemy.makeRandom("AgentToken"),
});

const BudgetHashKey = Alchemy.makeRandom("BudgetHashKey");

const DAY_MS = 86_400_000;
const TEST_DAY_MS = 1_000;

const PRODUCTION = { name: "smart-contractor", domain: "multiagency.services" } as const;

const SmartContractor = (
  tokens: Effect.Success<typeof BearerTokens>,
  budgetHashKey: Effect.Success<typeof BudgetHashKey>,
  operatorKey: Option.Option<Redacted.Redacted<string>>,
  dayMs: number,
  production: boolean,
) =>
  Workers.Worker("SmartContractor", {
    main: "./deploy/dist/deploy/worker.js",
    ...(production ? PRODUCTION : {}),
    workersDev: true,
    assets: { directory: "./web/dist", runWorkerFirst: ["/api/*"] },
    env: {
      NETWORK: network,
      CONTRACTOR_ACCOUNT: process.env.CONTRACTOR_ACCOUNT ?? "0.0.11716572",
      ...(process.env.HCS_TOPIC ? { HCS_TOPIC: process.env.HCS_TOPIC } : {}),
      ...(process.env.OPERATOR_ACCOUNT ? { OPERATOR_ACCOUNT: process.env.OPERATOR_ACCOUNT } : {}),
      ...(Option.isSome(operatorKey) ? { OPERATOR_KEY: operatorKey.value } : {}),
      ...(process.env.HEDERA_NODE ? { HEDERA_NODE: process.env.HEDERA_NODE } : {}),
      ...(process.env.MIRROR_NODE ? { MIRROR_NODE: process.env.MIRROR_NODE } : {}),
      FACILITATOR_URL: process.env.FACILITATOR_URL ?? FACILITATORS[network],
      BUDGETS: Workers.DurableObject<BudgetDO>("BudgetDO", {
        className: "BudgetDO",
      }),
      PAYMENTS: Workers.DurableObject<PaymentsDO>("PaymentsDO", {
        className: "PaymentsDO",
      }),
      DAY_LENGTH_MS: String(dayMs),
      BUDGET_HASH_KEY: budgetHashKey,
      BEARER_TOKENS: Output.map(
        Output.all(tokens.Customer, tokens.Contractor, tokens.Agent),
        ([customer, contractor, agent]) =>
          Redacted.make(
            JSON.stringify({
              [Redacted.value(customer)]: { role: "Customer", who: process.env.CUSTOMER_ACCOUNT ?? "customer" },
              [Redacted.value(contractor)]: { role: "Contractor", who: "contractor" },
              [Redacted.value(agent)]: { role: "Agent", who: "agent" },
            }),
          ),
      ),
    },
  });

export type SmartContractorEnv = Workers.InferEnv<ReturnType<typeof SmartContractor>>;

const requestJson = (
  url: string,
  method: "GET" | "POST",
  body?: unknown,
  token?: Redacted.Redacted<string>,
) =>
  Effect.gen(function* () {
    const response =
      method === "GET"
        ? yield* HttpClient.get(url)
        : yield* HttpClient.post(url, {
            body: HttpBody.jsonUnsafe(body),
            headers: token === undefined ? {} : { authorization: `Bearer ${Redacted.value(token)}` },
          });
    const data = yield* response.json;
    return { status: response.status, data };
  });

type Role = "Customer" | "Contractor" | "Agent";

const VerifyDeploy = Alchemy.Action(
  "VerifyDeploy",
  (input: {
    url: string;
    workerName: string;
    readOnly: boolean;
    customer: Redacted.Redacted<string>;
    contractor: Redacted.Redacted<string>;
    agent: Redacted.Redacted<string>;
  }) =>
    Effect.gen(function* () {
      const base = input.url.replace(/\/$/, "");
      const health = yield* requestJson(`${base}/api/health`, "GET").pipe(
        Effect.filterOrFail(
          (res) => res.status === 200,
          (res) => new Error(`health returned ${res.status}`),
        ),
        Effect.retry({
          schedule: Schedule.exponential("250 millis"),
          times: 12,
        }),
      );
      const budgetId = `smoke-${Date.now()}`;
      const expectStatus = (step: string, status: number) => (res: { status: number }) =>
        res.status === status ? Effect.void : Effect.fail(new Error(`${step}: expected ${status}, got ${res.status}`));
      if (input.readOnly) {
        const page = yield* HttpClient.get(base).pipe(Effect.map((response) => ({ status: response.status })));
        yield* expectStatus("page", 200)(page);
        yield* expectStatus("unpaid retainer", 402)(yield* requestJson(`${base}/api/budgets/${budgetId}/retain`, "POST", {}));
        return { verified: true, healthStatus: health.status, budgetId, finalStatus: "read only", buildPaid: 0 };
      }
      const tokens = { Customer: input.customer, Contractor: input.contractor, Agent: input.agent };
      const send = ({ type, ...carried }: { type: string; [field: string]: unknown }, by: Role) =>
        requestJson(`${base}/api/budgets/${budgetId}/${type}`, "POST", carried, tokens[by]);
      const anonymous = yield* requestJson(`${base}/api/budgets/${budgetId}/fund`, "POST", { amount: 10000, periodEnd: 30 });
      yield* expectStatus("unsigned fund", 401)(anonymous);
      yield* expectStatus("fund", 200)(yield* send({ type: "fund", amount: 10000, periodEnd: 30 }, "Customer"));
      yield* expectStatus("commit", 200)(yield* send({ type: "commit", job: 1, kind: "Build", fee: 7000, agent: "agent", deadline: 10 }, "Contractor"));
      yield* expectStatus("passCheck", 200)(yield* send({ type: "passCheck", job: 1 }, "Contractor"));
      const merged = yield* send({ type: "merge", job: 1 }, "Customer");
      const body = merged.data as { readonly budget?: { readonly first?: { readonly status?: string; readonly passed?: boolean; readonly merged?: boolean } } };
      const first = body.budget?.first;
      if (merged.status !== 200 || first?.status !== "Committed" || !first.passed || !first.merged) {
        return yield* Effect.fail(new Error(`expected the build job checked and merged, got ${JSON.stringify(body)}`));
      }
      yield* expectStatus("release has no route", 404)(yield* send({ type: "release", job: 1, tx: `smoke-${budgetId}` }, "Contractor"));
      return { verified: true, healthStatus: health.status, budgetId, finalStatus: first.status, buildPaid: 0 };
    }).pipe(Effect.provide(FetchHttpClient.layer)),
);

const providers = await workerOnlyProviders<Providers>({ from: import.meta.url });

const state = await resolveAlchemyStateLayer<State>({
  from: import.meta.url,
  defaultPrefix: "alchemy/smart-contractor/",
});

export default Alchemy.Stack(
  "Contractor",
  {
    providers,
    state,
  },
  Effect.gen(function* () {
    const ctx = yield* Alchemy.AlchemyContext;
    const stageName = yield* Alchemy.Stage;
    const stageTarget = resolveStage({ stage: stageName, cwd: import.meta.dirname });
    assertStageGuard(stageTarget, {});
    const bearerTokens = yield* BearerTokens;
    const budgetHashKey = yield* BudgetHashKey;
    const dayMs = stageTarget.kind === "test" ? TEST_DAY_MS : DAY_MS;
    const operatorKey = yield* Config.option(Config.Redacted("OPERATOR_KEY"));
    const worker = yield* SmartContractor(bearerTokens, budgetHashKey, operatorKey, dayMs, stageTarget.kind === "production").pipe(
      Alchemy.AdoptPolicy.adopt(true),
    );
    if (ctx.dev) {
      return {
        url: worker.url.as<string>(),
        workerName: worker.workerName,
        verified: false,
        bearerTokens,
        budgetHashKey,
      };
    }
    const verification = yield* VerifyDeploy({
      url: worker.url.as<string>(),
      workerName: worker.workerName,
      readOnly: stageTarget.kind === "production",
      customer: bearerTokens.Customer,
      contractor: bearerTokens.Contractor,
      agent: bearerTokens.Agent,
    });
    return {
      url: worker.url.as<string>(),
      workerName: worker.workerName,
      verified: verification.verified,
      bearerTokens,
      budgetHashKey,
    };
  }),
);
