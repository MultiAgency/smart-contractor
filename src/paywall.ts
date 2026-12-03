import { HTTPFacilitatorClient, x402HTTPResourceServer, x402ResourceServer, type ProcessSettleResultResponse } from "@x402/core/server";
import { decodePaymentSignatureHeader } from "@x402/core/http";
import type { PaymentPayload, PaymentRequirements } from "@x402/core/types";
import { HBAR_ASSET_ID, inspectHederaTransaction, isCryptoTransferPayload, mirrorNodeUrlForNetwork } from "@x402/hedera";
import { ExactHederaScheme } from "@x402/hedera/exact/server";
import { HonoAdapter } from "@x402/hono";
import type { Context } from "hono";
import type { PaymentIdentity } from "./deliveries.ts";

export type Network = "hedera:testnet" | "hedera:mainnet";

/** Blocky402, which checks Hedera payments and submits them, paying the network fee. */
const FACILITATORS: Record<Network, string> = {
  "hedera:testnet": "https://api.testnet.blocky402.com",
  "hedera:mainnet": "https://api.blocky402.com",
};

/** What each paid route sells, and its price in US cents. */
function products(env: Env): Record<string, { cents: number; description: string }> {
  return {
    "GET /price": {
      cents: 0.2,
      description: "The USD price of HBAR that independent sources agree on. Charged only when it is verified.",
    },
    "POST /jobs": {
      cents: Number(env.JOB_PRICE_CENTS),
      description: "A coding agent fixes a GitHub issue. Refunded if its pull request is not merged by the deadline.",
    },
  };
}

/** How long a buyer's signed payment must stay collectable: Hedera transactions are valid for at most 180 seconds. */
const PAYMENT_WINDOW_SECONDS = 60;

/** A buyer's payment that the facilitator has verified and nobody has collected. Nothing is charged unless it is collected. */
export interface Held {
  payload: PaymentPayload;
  requirements: PaymentRequirements;
  extensions: Record<string, unknown>;
  /** The account the payment comes from, whose signature the facilitator checked; undefined for other payment kinds. */
  payer?: string;
  /** Undefined for payment kinds other than cryptoTransfer. */
  identity?: PaymentIdentity;
}

/** The payment a request carries, decoded but not yet checked; undefined if it carries none that decodes. */
export function offered(c: Context): PaymentPayload | undefined {
  const header = c.req.header("payment-signature") || c.req.header("x-payment");
  if (!header) return undefined;
  try {
    return decodePaymentSignatureHeader(header);
  } catch {
    return undefined;
  }
}

/** A cryptoTransfer payment's identity: the transaction id it will run under and a SHA-256 of its signed bytes. */
export async function identify(payload: PaymentPayload): Promise<PaymentIdentity | undefined> {
  if (!isCryptoTransferPayload(payload.payload)) return undefined;
  const signed = payload.payload.transaction;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(signed));
  const fingerprint = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return { transaction: inspectHederaTransaction(signed).transactionId, fingerprint };
}

/** The account a cryptoTransfer payment debits for the asset being paid: the buyer, as against the fee payer. */
export function payerOf(payload: PaymentPayload, asset: string): string | undefined {
  if (!isCryptoTransferPayload(payload.payload)) return undefined;
  const transaction = inspectHederaTransaction(payload.payload.transaction);
  const transfers = asset === HBAR_ASSET_ID ? transaction.hbarTransfers : (transaction.tokenTransfers[asset] ?? []);
  const debited = transfers.filter((t) => BigInt(t.amount) < 0n).map((t) => t.accountId);
  return debited.length === 1 ? debited[0] : undefined;
}

/**
 * The price in tinybars at the network's own exchange rate, which changes hourly. A buyer who signs just before the
 * change and pays just after is asked to pay again.
 */
async function tinybars(network: Network, cents: number): Promise<string> {
  const response = await fetch(`${mirrorNodeUrlForNetwork(network)}/api/v1/network/exchangerate`);
  if (!response.ok) throw new Error(`exchange rate: HTTP ${response.status}`);
  const { current_rate } = (await response.json()) as { current_rate: { cent_equivalent: number; hbar_equivalent: number } };
  return String(Math.ceil((cents * current_rate.hbar_equivalent * 1e8) / current_rate.cent_equivalent));
}

// One server per isolate, built on first use because network access exists only inside a request.
let server: Promise<x402HTTPResourceServer> | undefined;

function x402(env: Env): Promise<x402HTTPResourceServer> {
  server ??= build(env).catch((error: unknown) => {
    server = undefined;
    throw error;
  });
  return server;
}

async function build(env: Env): Promise<x402HTTPResourceServer> {
  const network = env.NETWORK as Network;
  const option = { scheme: "exact", network, payTo: env.SECRETARY_ACCOUNT, maxTimeoutSeconds: PAYMENT_WINDOW_SECONDS };
  const resources = new x402ResourceServer(new HTTPFacilitatorClient({ url: FACILITATORS[network] }));
  resources.register(network, new ExactHederaScheme());
  const routes = Object.fromEntries(
    Object.entries(products(env)).map(([route, { cents, description }]) => [
      route,
      {
        description,
        mimeType: "application/json",
        accepts: [
          { ...option, price: `$${cents / 100}` },
          { ...option, price: async () => ({ asset: HBAR_ASSET_ID, amount: await tinybars(network, cents) }) },
        ],
      },
    ]),
  );
  const http = new x402HTTPResourceServer(resources, routes);
  await http.initialize();
  return http;
}

/**
 * Verifies the request's payment without collecting it. Returns the payment, or the response to send instead: the
 * payment terms when there is no payment, or why the payment was refused.
 */
export async function hold(c: Context<{ Bindings: Env }>): Promise<Held | Response> {
  const adapter = new HonoAdapter(c);
  const result = await (await x402(c.env)).processHTTPRequest({
    adapter,
    path: c.req.path,
    method: c.req.method,
    paymentHeader: adapter.getHeader("payment-signature") || adapter.getHeader("x-payment"),
  });
  if (result.type === "no-payment-required") throw new Error(`${c.req.method} ${c.req.path} is not a paid route`);
  if (result.type === "payment-error") {
    const { status, headers, body, isHtml } = result.response;
    const response = isHtml ? c.html(String(body ?? ""), status as 402) : c.json(body ?? {}, status as 402);
    for (const [name, value] of Object.entries(headers)) response.headers.set(name, value);
    return response;
  }
  const { paymentPayload: payload, paymentRequirements: requirements } = result;
  return {
    payload,
    requirements,
    extensions: result.declaredExtensions ?? {},
    payer: payerOf(payload, requirements.asset),
    identity: await identify(payload),
  };
}

/** Collects a held payment through the facilitator. Hedera refuses a transaction it has already run, so a payment is collected once. */
export async function collect(env: Env, held: Held): Promise<ProcessSettleResultResponse> {
  return (await x402(env)).processSettlement(held.payload, held.requirements, held.extensions);
}
