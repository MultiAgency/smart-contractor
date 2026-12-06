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
import type { AlertsDO, BoardsDO, BudgetDO, InstallationsDO, LinksDO, MergesDO, PaymentsDO, PostsDO, PreviewsDO } from "./deploy/worker.ts";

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

const DAY_MS = 86_400_000;
const TEST_DAY_MS = 1_000;

const PRODUCTION = { name: "smart-contractor", domain: "multiagency.services" } as const;

const GITHUB_APP = { id: "6062487", slug: "general-contractor" } as const;

const ALERT_REPOSITORY = "MultiAgency/smart-contractor";

const DAILY_AT_NOON_UTC = "0 12 * * *";

interface GitHubSecrets {
  readonly webhookSecret: Option.Option<Redacted.Redacted<string>>;
  readonly appKey: Option.Option<Redacted.Redacted<string>>;
  readonly clientSecret: Option.Option<Redacted.Redacted<string>>;
}

const SmartContractor = (
  tokens: Effect.Success<typeof BearerTokens>,
  sessionSecret: Effect.Success<ReturnType<typeof Alchemy.makeRandom>>,
  budgetKeySecret: Effect.Success<ReturnType<typeof Alchemy.makeRandom>>,
  operatorKey: Option.Option<Redacted.Redacted<string>>,
  github: GitHubSecrets,
  dayMs: number,
  production: boolean,
  alerting: boolean,
) =>
  Workers.Worker("SmartContractor", {
    main: "./deploy/dist/deploy/worker.js",
    ...(production ? PRODUCTION : {}),
    workersDev: true,
    crons: [DAILY_AT_NOON_UTC],
    assets: { directory: "./web/dist", runWorkerFirst: ["/api/*"], notFoundHandling: "single-page-application" },
    env: {
      NETWORK: network,
      CONTRACTOR_ACCOUNT: process.env.CONTRACTOR_ACCOUNT ?? "0.0.11716572",
      ...(process.env.HCS_TOPIC ? { HCS_TOPIC: process.env.HCS_TOPIC } : {}),
      ...(process.env.OPERATOR_ACCOUNT ? { OPERATOR_ACCOUNT: process.env.OPERATOR_ACCOUNT } : {}),
      ...(Option.isSome(operatorKey) ? { OPERATOR_KEY: operatorKey.value } : {}),
      ...(process.env.HEDERA_NODE ? { HEDERA_NODE: process.env.HEDERA_NODE } : {}),
      ...(process.env.MIRROR_NODE ? { MIRROR_NODE: process.env.MIRROR_NODE } : {}),
      ...(process.env.CLIENT_ACCOUNT_CONTRACT ? { CLIENT_ACCOUNT_CONTRACT: process.env.CLIENT_ACCOUNT_CONTRACT } : {}),
      ...(process.env.CLIENT_ACCOUNT_ADDRESS ? { CLIENT_ACCOUNT_ADDRESS: process.env.CLIENT_ACCOUNT_ADDRESS } : {}),
      ...(process.env.COMMERCE_CONTRACT ? { COMMERCE_CONTRACT: process.env.COMMERCE_CONTRACT } : {}),
      ...(process.env.RETIRED_CLIENT_ACCOUNTS ? { RETIRED_CLIENT_ACCOUNTS: process.env.RETIRED_CLIENT_ACCOUNTS } : {}),
      FACILITATOR_URL: process.env.FACILITATOR_URL ?? FACILITATORS[network],
      GITHUB_APP_ID: GITHUB_APP.id,
      GITHUB_APP_SLUG: GITHUB_APP.slug,
      ...(alerting ? { ALERT_REPOSITORY } : {}),
      ...(Option.isSome(github.webhookSecret) ? { GITHUB_WEBHOOK_SECRET: github.webhookSecret.value } : {}),
      ...(Option.isSome(github.appKey) ? { GITHUB_APP_PRIVATE_KEY: github.appKey.value } : {}),
      ...(process.env.GITHUB_CLIENT_ID ? { GITHUB_CLIENT_ID: process.env.GITHUB_CLIENT_ID } : {}),
      ...(Option.isSome(github.clientSecret) ? { GITHUB_CLIENT_SECRET: github.clientSecret.value } : {}),
      ...(process.env.GITHUB_WEB ? { GITHUB_WEB: process.env.GITHUB_WEB } : {}),
      ...(process.env.GITHUB_API ? { GITHUB_API: process.env.GITHUB_API } : {}),
      ...(process.env.CONTRACTOR_LOGIN ? { CONTRACTOR_LOGIN: process.env.CONTRACTOR_LOGIN } : {}),
      SESSION_SECRET: sessionSecret,
      BUDGET_KEY_SECRET: budgetKeySecret,
      BUDGETS: Workers.DurableObject<BudgetDO>("BudgetDO", {
        className: "BudgetDO",
      }),
      PAYMENTS: Workers.DurableObject<PaymentsDO>("PaymentsDO", {
        className: "PaymentsDO",
      }),
      INSTALLATIONS: Workers.DurableObject<InstallationsDO>("InstallationsDO", {
        className: "InstallationsDO",
      }),
      LINKS: Workers.DurableObject<LinksDO>("LinksDO", {
        className: "LinksDO",
      }),
      MERGES: Workers.DurableObject<MergesDO>("MergesDO", {
        className: "MergesDO",
      }),
      POSTS: Workers.DurableObject<PostsDO>("PostsDO", {
        className: "PostsDO",
      }),
      PREVIEWS: Workers.DurableObject<PreviewsDO>("PreviewsDO", {
        className: "PreviewsDO",
      }),
      BOARDS: Workers.DurableObject<BoardsDO>("BoardsDO", {
        className: "BoardsDO",
      }),
      ALERTS: Workers.DurableObject<AlertsDO>("AlertsDO", {
        className: "AlertsDO",
      }),
      DAY_LENGTH_MS: String(dayMs),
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

const VerifyDeploy = Alchemy.Action(
  "VerifyDeploy",
  (input: {
    url: string;
    workerName: string;
    versionId: string | undefined;
    readOnly: boolean;
    clientAccount: boolean;
    customer: Redacted.Redacted<string>;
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
      const claimed = yield* requestJson(`${base}/api/budgets/${budgetId}/fund`, "POST", { amount: 10000, periodEnd: 30 }, input.customer);
      if (!input.clientAccount) {
        const error = (claimed.data as { readonly error?: unknown }).error;
        if (claimed.status !== 503 || error !== "client_account_not_configured") {
          return yield* Effect.fail(new Error(`fund without a client account: expected 503 client_account_not_configured, got ${claimed.status} ${JSON.stringify(claimed.data)}`));
        }
        return { verified: true, healthStatus: health.status, budgetId, finalStatus: "client account not configured", buildPaid: 0 };
      }
      yield* expectStatus("fund claimed by a token", 400)(claimed);
      return { verified: true, healthStatus: health.status, budgetId, finalStatus: "Unfunded", buildPaid: 0 };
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
    if (stageTarget.kind === "production" && process.env.ALCHEMY_STATE_STORE !== "cloudflare") {
      return yield* Effect.die(new Error("production keeps its state in Cloudflare's state store: set ALCHEMY_STATE_STORE=cloudflare"));
    }
    const bearerTokens = yield* BearerTokens;
    const dayMs = stageTarget.kind === "test" ? TEST_DAY_MS : DAY_MS;
    const operatorKey = yield* Config.option(Config.Redacted("OPERATOR_KEY"));
    const github = {
      webhookSecret: yield* Config.option(Config.Redacted("GITHUB_WEBHOOK_SECRET")),
      appKey: yield* Config.option(Config.Redacted("GITHUB_APP_PRIVATE_KEY")),
      clientSecret: yield* Config.option(Config.Redacted("GITHUB_CLIENT_SECRET")),
    };
    const sessionSecret = yield* Alchemy.makeRandom("SessionSecret");
    const budgetKeySecret = yield* Alchemy.makeRandom("BudgetKeySecret");
    const worker = yield* SmartContractor(bearerTokens, sessionSecret, budgetKeySecret, operatorKey, github, dayMs, stageTarget.kind === "production", stageTarget.kind === "production" || stageTarget.kind === "test").pipe(
      Alchemy.AdoptPolicy.adopt(true),
    );
    if (ctx.dev) {
      return {
        url: worker.url.as<string>(),
        workerName: worker.workerName,
        verified: false,
        bearerTokens,
      };
    }
    const verification = yield* VerifyDeploy({
      url: worker.url.as<string>(),
      workerName: worker.workerName,
      versionId: worker.versionId,
      readOnly: stageTarget.kind === "production",
      clientAccount: Boolean(process.env.CLIENT_ACCOUNT_CONTRACT && process.env.COMMERCE_CONTRACT),
      customer: bearerTokens.Customer,
    });
    return {
      url: worker.url.as<string>(),
      workerName: worker.workerName,
      verified: verification.verified,
      bearerTokens,
    };
  }),
);
