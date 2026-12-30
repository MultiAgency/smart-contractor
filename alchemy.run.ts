import type { Providers } from "@alchemy.run/cloudflare/Providers";
import * as KV from "@alchemy.run/cloudflare/KV";
import * as Workers from "@alchemy.run/cloudflare/Workers";
import * as Alchemy from "alchemy";
import * as Output from "alchemy/Output";
import type { StackServices } from "alchemy/Stack";
import type { State } from "alchemy/State/State";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpBody from "effect/http/HttpBody";
import * as HttpClient from "effect/http/HttpClient";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import { Wallet } from "ethers";
import {
  assertStageGuard,
  resolveAlchemyStateLayer,
  resolveStage,
  workerOnlyProviders,
} from "vibestack/alchemy";
import type { AccountLinksDO, AlertsDO, BoardsDO, BudgetLedgerDO, FundingsDO, InstallationsDO, JobPostsDO, MergeWatchDO, PaymentClaimsDO, PreviewsDO, RepositoryAccountDO, SenderDO, WritersDO } from "./deploy/worker.ts";
import { CHAINS, DEFAULT_CHAIN } from "./src/chain/chains.ts";
import { retainerUsdc } from "./src/retainer.ts";
import { DAILY_AT_NOON_UTC, EVERY_QUARTER_HOUR } from "./deploy/crons.ts";

const chainSettings = () => {
  const chain = process.env.CHAIN ?? DEFAULT_CHAIN;
  const known = CHAINS[chain];
  const setting = (variable: string, fallback: string | undefined): string => {
    const value = process.env[variable] || fallback;
    if (value === undefined) throw new Error(`${variable} is not set, and ${chain} is not a chain with a default for it`);
    return value;
  };
  return {
    CHAIN: chain,
    CHAIN_RPC: process.env.CHAIN_RPC ? Redacted.make(process.env.CHAIN_RPC) : setting("CHAIN_RPC", known?.rpc),
    USDC_ADDRESS: setting("USDC_ADDRESS", known?.usdc.address),
    USDC_NAME: setting("USDC_NAME", known?.usdc.name),
    USDC_VERSION: setting("USDC_VERSION", known?.usdc.version),
    FACILITATOR_URL: setting("FACILITATOR_URL", known?.facilitator),
    CONTRACTOR_ACCOUNT: setting("CONTRACTOR_ACCOUNT", undefined),
    RETAINER_USDC: String(retainerUsdc(process.env.RETAINER_USDC)),
  };
};

const legacyContractorId = (id: string | undefined): string => {
  if (id === undefined || !/^[1-9]\d*$/.test(id)) throw new Error("CONTRACTOR_LOGIN is set, so CONTRACTOR_ID must be that account's GitHub id: a login can change hands, its id cannot");
  return id;
};

const BearerTokens = Effect.all({
  Customer: Alchemy.makeRandom("CustomerToken"),
  Contractor: Alchemy.makeRandom("ContractorToken"),
  Agent: Alchemy.makeRandom("AgentToken"),
});

const DAY_MS = 86_400_000;
const TEST_DAY_MS = 1_000;

const PRODUCTION = { name: "smart-contractor", domain: "multiagency.services" } as const;

const GITHUB_APP = { id: "6062487", slug: "general-contractor", user: "364949984" } as const;

const ALERT_REPOSITORY = "MultiAgency/smart-contractor";

interface GitHubSecrets {
  readonly webhookSecret: Option.Option<Redacted.Redacted<string>>;
  readonly appKey: Option.Option<Redacted.Redacted<string>>;
  readonly clientSecret: Option.Option<Redacted.Redacted<string>>;
}

const SmartContractor = (
  tokens: Effect.Success<typeof BearerTokens>,
  sessionSecret: Effect.Success<ReturnType<typeof Alchemy.makeRandom>>,
  budgetKeySecret: Effect.Success<ReturnType<typeof Alchemy.makeRandom>>,
  oauthKv: Effect.Success<ReturnType<typeof KV.Namespace>>,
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
    compatibility: { flags: ["global_fetch_strictly_public"] },
    crons: [DAILY_AT_NOON_UTC, EVERY_QUARTER_HOUR],
    assets: { directory: "./web/dist", runWorkerFirst: ["/api/*", "/llms.txt", "/.well-known/oauth-*"], notFoundHandling: "single-page-application" },
    env: {
      ...chainSettings(),
      ...(process.env.BOOKS_ADDRESS ? { BOOKS_ADDRESS: process.env.BOOKS_ADDRESS } : {}),
      ...(Option.isSome(operatorKey) ? { OPERATOR_KEY: operatorKey.value } : {}),
      ...(process.env.CLIENT_ACCOUNT_ADDRESS ? { CLIENT_ACCOUNT_ADDRESS: process.env.CLIENT_ACCOUNT_ADDRESS } : {}),
      ...(process.env.COMMERCE_ADDRESS ? { COMMERCE_ADDRESS: process.env.COMMERCE_ADDRESS } : {}),
      ...(process.env.RETIRED_CLIENT_ACCOUNTS ? { RETIRED_CLIENT_ACCOUNTS: process.env.RETIRED_CLIENT_ACCOUNTS } : {}),
      GITHUB_APP_ID: GITHUB_APP.id,
      GITHUB_APP_SLUG: GITHUB_APP.slug,
      GITHUB_APP_USER_ID: GITHUB_APP.user,
      ...(alerting ? { ALERT_REPOSITORY } : {}),
      ...(Option.isSome(github.webhookSecret) ? { GITHUB_WEBHOOK_SECRET: github.webhookSecret.value } : {}),
      ...(Option.isSome(github.appKey) ? { GITHUB_APP_PRIVATE_KEY: github.appKey.value } : {}),
      ...(process.env.GITHUB_CLIENT_ID ? { GITHUB_CLIENT_ID: process.env.GITHUB_CLIENT_ID } : {}),
      ...(Option.isSome(github.clientSecret) ? { GITHUB_CLIENT_SECRET: github.clientSecret.value } : {}),
      ...(process.env.GITHUB_WEB ? { GITHUB_WEB: process.env.GITHUB_WEB } : {}),
      ...(process.env.CONTRACTOR_MODEL ? { CONTRACTOR_MODEL: process.env.CONTRACTOR_MODEL } : {}),
      ...(process.env.NEARAI_API_KEY ? { NEARAI_API_KEY: Redacted.make(process.env.NEARAI_API_KEY) } : {}),
      ...(process.env.NEARAI_BASE_URL ? { NEARAI_BASE_URL: process.env.NEARAI_BASE_URL } : {}),
      ...(process.env.GITHUB_API ? { GITHUB_API: process.env.GITHUB_API } : {}),
      ...(process.env.CONTRACTOR_LOGIN ? { CONTRACTOR_LOGIN: process.env.CONTRACTOR_LOGIN, CONTRACTOR_ID: legacyContractorId(process.env.CONTRACTOR_ID) } : {}),
      SESSION_SECRET: sessionSecret,
      BUDGET_KEY_SECRET: budgetKeySecret,
      OAUTH_KV: oauthKv,
      BUDGETS: Workers.DurableObject<BudgetLedgerDO>("BudgetLedgerDO", {
        className: "BudgetLedgerDO",
      }),
      ACCOUNTS: Workers.DurableObject<RepositoryAccountDO>("RepositoryAccountDO", {
        className: "RepositoryAccountDO",
      }),
      PAYMENTS: Workers.DurableObject<PaymentClaimsDO>("PaymentClaimsDO", {
        className: "PaymentClaimsDO",
      }),
      INSTALLATIONS: Workers.DurableObject<InstallationsDO>("InstallationsDO", {
        className: "InstallationsDO",
      }),
      LINKS: Workers.DurableObject<AccountLinksDO>("AccountLinksDO", {
        className: "AccountLinksDO",
      }),
      MERGES: Workers.DurableObject<MergeWatchDO>("MergeWatchDO", {
        className: "MergeWatchDO",
      }),
      POSTS: Workers.DurableObject<JobPostsDO>("JobPostsDO", {
        className: "JobPostsDO",
      }),
      WRITERS: Workers.DurableObject<WritersDO>("WritersDO", {
        className: "WritersDO",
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
      SENDER: Workers.DurableObject<SenderDO>("SenderDO", {
        className: "SenderDO",
      }),
      FUNDINGS: Workers.DurableObject<FundingsDO>("FundingsDO", {
        className: "FundingsDO",
      }),
      DAY_LENGTH_MS: String(dayMs),
      BEARER_TOKENS: Output.map(
        Output.all(tokens.Customer, tokens.Contractor, tokens.Agent),
        ([customer, contractor, agent]) =>
          Redacted.make(
            JSON.stringify({
              [Redacted.value(customer)]: { role: "Customer", who: (process.env.CUSTOMER_ACCOUNT ?? "customer").toLowerCase() },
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

type KVProvider = ReturnType<typeof KV.NamespaceProvider>;

export const kvProviders = async (from: string) =>
  Layer.provideMerge(KV.NamespaceProvider(), await workerOnlyProviders<Providers | Exclude<Layer.Services<KVProvider>, StackServices>>({ from }));

const providers = await kvProviders(import.meta.url);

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
    if (stageTarget.kind === "production" && !process.env.VITE_PRIVY_APP_ID) {
      return yield* Effect.die(new Error("production's pages connect wallets through Privy: set VITE_PRIVY_APP_ID"));
    }
    const bearerTokens = yield* BearerTokens;
    const dayMs = stageTarget.kind === "test" ? TEST_DAY_MS : DAY_MS;
    const operatorKey = yield* Config.option(Config.Redacted("OPERATOR_KEY"));
    if (Option.isSome(operatorKey) && new Wallet(Redacted.value(operatorKey.value)).address.toLowerCase() === process.env.CONTRACTOR_ACCOUNT?.toLowerCase()) {
      return yield* Effect.die(new Error("CONTRACTOR_ACCOUNT is the operator's own address: the revenue account must not be the key the Worker holds"));
    }
    const github = {
      webhookSecret: yield* Config.option(Config.Redacted("GITHUB_WEBHOOK_SECRET")),
      appKey: yield* Config.option(Config.Redacted("GITHUB_APP_PRIVATE_KEY")),
      clientSecret: yield* Config.option(Config.Redacted("GITHUB_CLIENT_SECRET")),
    };
    const sessionSecret = yield* Alchemy.makeRandom("SessionSecret");
    const budgetKeySecret = yield* Alchemy.makeRandom("BudgetKeySecret");
    const oauthKv = yield* KV.Namespace("OAuthKV");
    const worker = yield* SmartContractor(bearerTokens, sessionSecret, budgetKeySecret, oauthKv, operatorKey, github, dayMs, stageTarget.kind === "production", stageTarget.kind === "production" || stageTarget.kind === "test").pipe(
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
      clientAccount: Boolean(process.env.CLIENT_ACCOUNT_ADDRESS && process.env.COMMERCE_ADDRESS),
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
