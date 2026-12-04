export interface PaymentRequirements {
  readonly scheme: "exact";
  readonly network: string;
  readonly amount: string;
  readonly asset: string;
  readonly payTo: string;
  readonly maxTimeoutSeconds: number;
  readonly extra: { readonly feePayer: string; readonly [field: string]: unknown };
  readonly [field: string]: unknown;
}

export interface PaymentRequired {
  readonly x402Version: number;
  readonly resource?: unknown;
  readonly accepts: readonly PaymentRequirements[];
}

export interface Settled {
  readonly success: boolean;
  readonly transaction?: string;
  readonly transactionId?: string;
  readonly payer?: string;
  readonly errorReason?: string;
  readonly errorMessage?: string;
}

export const facilitator = {
  testnet: { url: "https://api.testnet.blocky402.com", feePayer: "0.0.7162784" },
} as const;

const fromBase64Json = (encoded: string): unknown => JSON.parse(atob(encoded));
const toBase64Json = (value: unknown) => btoa(JSON.stringify(value));

const isPaymentRequired = (value: unknown): value is PaymentRequired =>
  typeof value === "object" && value !== null && Array.isArray((value as PaymentRequired).accepts);

/** What a 402 asks for: the v2 `PAYMENT-REQUIRED` header, or a v1 body. */
export async function paymentRequired(response: Response): Promise<PaymentRequired | undefined> {
  const header = response.headers.get("payment-required");
  const parsed = header === null ? await response.json().catch(() => undefined) : fromBase64Json(header);
  return isPaymentRequired(parsed) ? parsed : undefined;
}

/** The header that carries a signed payment on the retry, as the 402's version names it. */
export function paymentHeaders(required: PaymentRequired, accepted: PaymentRequirements, payload: { readonly transaction: string }): Record<string, string> {
  const signed = { x402Version: required.x402Version, resource: required.resource, accepted, payload };
  return required.x402Version >= 2
    ? { "payment-signature": toBase64Json(signed) }
    : { "x-payment": toBase64Json({ x402Version: 1, scheme: accepted.scheme, network: accepted.network, payload }) };
}

/** The settlement the server reports on its answer to a paid request. */
export function settlement(response: Response): Settled | undefined {
  const header = response.headers.get("payment-response") ?? response.headers.get("x-payment-response");
  return header === null ? undefined : (fromBase64Json(header) as Settled);
}

export const settledTransactionId = (settled: Settled | undefined, signed: string) => settled?.transactionId ?? settled?.transaction ?? signed;

/** Settles a signed payment straight with the facilitator: the proof page's path, with no resource server. */
export async function settle(requirements: PaymentRequirements, payload: { readonly transaction: string }): Promise<Settled> {
  const response = await fetch(`${facilitator.testnet.url}/settle`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      x402Version: 2,
      paymentPayload: { x402Version: 2, accepted: requirements, payload, resource: { url: location.href } },
      paymentRequirements: requirements,
    }),
  });
  const settled = (await response.json()) as Settled;
  if (!response.ok || !settled.success) {
    throw new Error(`The facilitator refused the payment: ${settled.errorReason ?? response.status} ${settled.errorMessage ?? ""}`.trim());
  }
  return settled;
}
