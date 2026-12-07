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
import { type ExactEIP3009Payload, isEIP3009Payload } from "@x402/evm";
import { ExactEvmScheme } from "@x402/evm/exact/server";
import { id as keccakOf } from "ethers";
import { authorizationStateData } from "../src/chain/calls.ts";
import { type Log, rpc } from "../src/chain/rpc.ts";

export interface RetainerEnv {
  readonly CHAIN: string;
  readonly CHAIN_RPC: string;
  readonly USDC_ADDRESS: string;
  readonly USDC_NAME: string;
  readonly USDC_VERSION: string;
  readonly CONTRACTOR_ACCOUNT: string;
  readonly FACILITATOR_URL: string;
}

export const RETAINER_CENTS = 800;
const RETAIN_ROUTE = "POST /api/budgets/:id/retain";
const PAYMENT_WINDOW_SECONDS = 60;
const UNITS_PER_CENT = 10_000n;
const CHAIN_DELAY_MS = 1_500;
const NONCE = /^0x[0-9a-f]{64}$/;
const ADDRESS = /^0x[0-9a-f]{40}$/;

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
  const network = env.CHAIN as `${string}:${string}`;
  const resources = new x402ResourceServer(new HTTPFacilitatorClient({ url: env.FACILITATOR_URL }));
  resources.register(network, new ExactEvmScheme());
  const http = new x402HTTPResourceServer(resources, {
    [RETAIN_ROUTE]: {
      description: "Smart Contractor's retainer for one week of work on a repository.",
      mimeType: "application/json",
      accepts: [
        {
          scheme: "exact",
          network,
          payTo: env.CONTRACTOR_ACCOUNT,
          price: {
            amount: String(BigInt(RETAINER_CENTS) * UNITS_PER_CENT),
            asset: env.USDC_ADDRESS,
            extra: { name: env.USDC_NAME, version: env.USDC_VERSION, assetTransferMethod: "eip3009" },
          },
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

const authorizationOf = (payload: PaymentPayload): ExactEIP3009Payload["authorization"] | undefined => {
  const evm = payload.payload as Parameters<typeof isEIP3009Payload>[0];
  return isEIP3009Payload(evm) ? evm.authorization : undefined;
};

const identify = (payload: PaymentPayload): PaymentIdentity | undefined => {
  const evm = payload.payload as Parameters<typeof isEIP3009Payload>[0];
  if (!isEIP3009Payload(evm)) return undefined;
  const { authorization, signature } = evm;
  const nonce = authorization.nonce.toLowerCase();
  const from = authorization.from.toLowerCase();
  if (!NONCE.test(nonce) || !ADDRESS.test(from) || typeof signature !== "string") return undefined;
  const signed = [from, authorization.to, authorization.value, authorization.validAfter, authorization.validBefore, nonce, signature].map((part) => String(part).toLowerCase());
  return { transaction: `${from}:${nonce}`, fingerprint: keccakOf(JSON.stringify(signed)) };
};

const payerOf = (payload: PaymentPayload, { asset, payTo, amount }: PaymentRequirements): string | undefined => {
  const authorization = authorizationOf(payload);
  if (authorization === undefined || payload.accepted.asset.toLowerCase() !== asset.toLowerCase()) return undefined;
  const from = authorization.from.toLowerCase();
  return authorization.to.toLowerCase() === payTo.toLowerCase() && BigInt(authorization.value) >= BigInt(amount) && ADDRESS.test(from) ? from : undefined;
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

export const heldBefore = (request: Request): Held | undefined => {
  const payload = offered(request);
  const identity = payload === undefined ? undefined : identify(payload);
  const payer = payload === undefined ? undefined : payerOf(payload, payload.accepted);
  return payload === undefined || identity === undefined || payer === undefined ? undefined : { payload, requirements: payload.accepted, payer, identity };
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
  const identity = identify(payload);
  const payer = payerOf(payload, requirements);
  if (identity === undefined || payer === undefined) {
    return { kind: "answer", response: answer({ error: "the payment must be one authorized transfer of the retainer, in USDC, from the customer's account to MultiAgency" }, 400) };
  }
  return { kind: "held", held: { payload, requirements, payer, identity } };
};

export const collect = async (env: RetainerEnv, held: Held): Promise<ProcessSettleResultResponse> =>
  (await paywall(env)).processSettlement(held.payload, held.requirements);

export const refusedBeforeSubmitting = (settlement: ProcessSettleResultResponse | undefined): boolean =>
  settlement !== undefined && !settlement.success && settlement.errorReason.startsWith("invalid_");

const AUTHORIZATION_USED = keccakOf("AuthorizationUsed(address,bytes32)");
const AUTHORIZATION_CANCELED = keccakOf("AuthorizationCanceled(address,bytes32)");
const TRANSFER = keccakOf("Transfer(address,address,uint256)");
const RATE_SAMPLE = 1_000n;

const topicOf = (address: string) => `0x${address.slice(2).toLowerCase().padStart(64, "0")}`;

type Chain = ReturnType<typeof rpc>;
type Block = Awaited<ReturnType<Chain["block"]>>;

const firstBlockSince = async (chain: Chain, latest: Block, since: bigint): Promise<string> => {
  const tip = BigInt(latest.number);
  const sample = tip < RATE_SAMPLE ? tip : RATE_SAMPLE;
  if (sample === 0n || latest.timestamp <= since) return latest.number;
  const elapsed = latest.timestamp - (await chain.block(`0x${(tip - sample).toString(16)}`)).timestamp;
  const back = elapsed <= 0n ? tip : (2n * (latest.timestamp - since) * sample) / elapsed + 1n;
  return `0x${(back >= tip ? 0n : tip - back).toString(16)}`;
};

export const credited = async (env: RetainerEnv, held: Held, attempts: number): Promise<string | false | undefined> => {
  const authorization = authorizationOf(held.payload);
  if (authorization === undefined) return false;
  const chain = rpc(env.CHAIN_RPC);
  const usdc = env.USDC_ADDRESS.toLowerCase();
  const payer = topicOf(authorization.from);
  const paidUs = (log: Log) => log.address === usdc && log.topics[0] === TRANSFER && log.topics[1] === payer && log.topics[2] === topicOf(held.requirements.payTo) && BigInt(log.data) >= BigInt(held.requirements.amount);
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, CHAIN_DELAY_MS));
    const latest = await chain.block();
    if (BigInt(await chain.call(usdc, authorizationStateData(authorization.from, authorization.nonce), latest.number)) === 0n) {
      if (latest.timestamp >= BigInt(authorization.validBefore)) return false;
      continue;
    }
    const fromBlock = await firstBlockSince(chain, latest, BigInt(authorization.validAfter));
    const logsOf = (event: string) => chain.logs({ address: usdc, topics: [event, payer, authorization.nonce.toLowerCase()], fromBlock });
    const [used, canceled] = await Promise.all([logsOf(AUTHORIZATION_USED), logsOf(AUTHORIZATION_CANCELED)]);
    if (canceled.length > 0) return false;
    const receipts = await Promise.all(used.map((log) => chain.settled(log.transactionHash)));
    const paying = receipts.flatMap((receipt) => receipt?.logs.filter(paidUs) ?? [])[0];
    if (paying !== undefined) return paying.transactionHash;
    if (used.length > 0 && receipts.every((receipt) => receipt !== undefined)) return false;
  }
  return undefined;
};
