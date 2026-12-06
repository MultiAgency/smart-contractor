import "./window.ts";
import { decodePaymentSignatureHeader } from "@x402/core/http";
import {
  HTTPFacilitatorClient,
  type HTTPAdapter,
  type ProcessSettleResultResponse,
  x402HTTPResourceServer,
  x402ResourceServer,
} from "@x402/core/server";
import type { PaymentPayload, PaymentRequirements } from "@x402/core/types";
import { inspectHederaTransaction, isCryptoTransferPayload, mirrorNodeUrlForNetwork } from "@x402/hedera";
import { ExactHederaScheme } from "@x402/hedera/exact/server";
import { mirrorNode } from "../src/hedera/mirror.ts";

export type Network = "hedera:testnet" | "hedera:mainnet";

export interface RetainerEnv {
  readonly NETWORK: string;
  readonly CONTRACTOR_ACCOUNT: string;
  readonly FACILITATOR_URL: string;
  readonly MIRROR_NODE?: string;
}

export const RETAINER_CENTS = 800;
const RETAIN_ROUTE = "POST /api/budgets/:id/retain";
const PAYMENT_WINDOW_SECONDS = 60;
const MIRROR_DELAY_MS = 1_500;
const EVM_ALIAS = /^\d+\.\d+\.([0-9a-fA-F]{40})$/;

const mirrorFor = (env: RetainerEnv) => mirrorNode(env.MIRROR_NODE ?? mirrorNodeUrlForNetwork(env.NETWORK as Network));

/** The payer's account as `0.0.N`, the form the client account's funder is read in: an EVM alias resolved through the mirror node. */
const accountOf = async (env: RetainerEnv, payer: string): Promise<string | undefined> => {
  const alias = EVM_ALIAS.exec(payer);
  return alias === null ? payer : mirrorFor(env).accountAt(`0x${alias[1].toLowerCase()}`);
};

export interface PaymentIdentity {
  readonly transaction: string;
  readonly fingerprint: string;
}

export interface Held {
  readonly payload: PaymentPayload;
  readonly requirements: PaymentRequirements;
  readonly payer: string;
  readonly identity: PaymentIdentity;
}

export type Hold = { readonly kind: "held"; readonly held: Held } | { readonly kind: "answer"; readonly response: Response };

class RequestAdapter implements HTTPAdapter {
  private readonly url: URL;
  constructor(private readonly request: Request) {
    this.url = new URL(request.url);
  }
  getHeader(name: string) {
    return this.request.headers.get(name) ?? undefined;
  }
  getMethod() {
    return this.request.method;
  }
  getPath() {
    return this.url.pathname;
  }
  getUrl() {
    return this.request.url;
  }
  getAcceptHeader() {
    return this.request.headers.get("accept") ?? "";
  }
  getUserAgent() {
    return this.request.headers.get("user-agent") ?? "";
  }
  getQueryParams() {
    const params: Record<string, string | string[]> = {};
    for (const name of new Set(this.url.searchParams.keys())) {
      const values = this.url.searchParams.getAll(name);
      params[name] = values.length === 1 ? values[0] : values;
    }
    return params;
  }
  getQueryParam(name: string) {
    const values = this.url.searchParams.getAll(name);
    return values.length === 0 ? undefined : values.length === 1 ? values[0] : values;
  }
}

let server: Promise<x402HTTPResourceServer> | undefined;

const paywall = (env: RetainerEnv): Promise<x402HTTPResourceServer> => {
  server ??= build(env).catch((error: unknown) => {
    server = undefined;
    throw error;
  });
  return server;
};

const build = async (env: RetainerEnv): Promise<x402HTTPResourceServer> => {
  const network = env.NETWORK as Network;
  const resources = new x402ResourceServer(new HTTPFacilitatorClient({ url: env.FACILITATOR_URL }));
  resources.register(network, new ExactHederaScheme());
  const http = new x402HTTPResourceServer(resources, {
    [RETAIN_ROUTE]: {
      description: "Smart Contractor's retainer for one week of work on a repository.",
      mimeType: "application/json",
      accepts: [
        {
          scheme: "exact",
          network,
          payTo: env.CONTRACTOR_ACCOUNT,
          price: `$${RETAINER_CENTS / 100}`,
          maxTimeoutSeconds: PAYMENT_WINDOW_SECONDS,
        },
      ],
    },
  });
  await http.initialize();
  return http;
};

const answer = (body: unknown, status: number, headers: Record<string, string> = {}) => {
  const merged = new Headers({ "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  for (const [name, value] of Object.entries(headers)) merged.set(name, value);
  return new Response(JSON.stringify(body ?? {}), { status, headers: merged });
};

const identify = async (payload: PaymentPayload): Promise<PaymentIdentity | undefined> => {
  if (!isCryptoTransferPayload(payload.payload)) return undefined;
  const signed = payload.payload.transaction;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(signed));
  const fingerprint = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return { transaction: inspectHederaTransaction(signed).transactionId, fingerprint };
};

const payerOf = (payload: PaymentPayload, { asset, payTo, amount }: PaymentRequirements): string | undefined => {
  if (!isCryptoTransferPayload(payload.payload)) return undefined;
  const transfers = inspectHederaTransaction(payload.payload.transaction).tokenTransfers[asset] ?? [];
  const credited = transfers.filter((t) => t.accountId === payTo).reduce((sum, t) => sum + BigInt(t.amount), 0n);
  const debited = transfers.filter((t) => BigInt(t.amount) < 0n).map((t) => t.accountId);
  return credited >= BigInt(amount) && debited.length === 1 ? debited[0] : undefined;
};

export const offered = (request: Request): PaymentPayload | undefined => {
  const header = request.headers.get("payment-signature") || request.headers.get("x-payment");
  if (!header) return undefined;
  try {
    return decodePaymentSignatureHeader(header);
  } catch {
    return undefined;
  }
};

export const hold = async (request: Request, env: RetainerEnv): Promise<Hold> => {
  const adapter = new RequestAdapter(request);
  const result = await (await paywall(env)).processHTTPRequest({
    adapter,
    path: adapter.getPath(),
    method: adapter.getMethod(),
    paymentHeader: adapter.getHeader("payment-signature") || adapter.getHeader("x-payment"),
  });
  if (result.type === "no-payment-required") throw new Error(`${RETAIN_ROUTE} is not a paid route`);
  if (result.type === "payment-error") {
    const { status, headers, body } = result.response;
    return { kind: "answer", response: answer(body, status, headers) };
  }
  const { paymentPayload: payload, paymentRequirements: requirements } = result;
  const identity = await identify(payload);
  const debited = payerOf(payload, requirements);
  if (identity === undefined || debited === undefined) {
    return { kind: "answer", response: answer({ error: "the payment must be one transfer of the retainer, in USDC, from the customer's account to MultiAgency" }, 400) };
  }
  const payer = await accountOf(env, debited).catch(() => null);
  if (payer === null) return { kind: "answer", response: answer({ error: "mirror_unreachable", message: "The mirror node could not resolve the paying EVM alias. Retry the same payment: it is not charged." }, 503) };
  if (payer === undefined) {
    return { kind: "answer", response: answer({ error: "alias_not_found", message: `The mirror node has no account for ${debited} yet. Retry the same payment once it does: it is not charged.` }, 400) };
  }
  return { kind: "held", held: { payload, requirements, payer, identity } };
};

export const collect = async (env: RetainerEnv, held: Held): Promise<ProcessSettleResultResponse> =>
  (await paywall(env)).processSettlement(held.payload, held.requirements);

export const refusedBeforeSubmitting = (settlement: ProcessSettleResultResponse | undefined): boolean =>
  settlement !== undefined && !settlement.success && settlement.errorReason.startsWith("invalid_");

export const credited = async (env: RetainerEnv, held: Held, attempts: number): Promise<boolean | undefined> => {
  const { payTo, asset, amount } = held.requirements;
  const mirror = mirrorFor(env);
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, MIRROR_DELAY_MS));
    const credits = await mirror.credits(held.identity.transaction);
    if (credits === undefined) continue;
    if (credits === "failed") return false;
    return credits.some((credit) => credit.token === asset && credit.account === payTo && credit.amount >= BigInt(amount));
  }
  return undefined;
};
