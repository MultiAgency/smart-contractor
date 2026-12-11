export interface PaymentRequirements {
  readonly scheme: "exact";
  readonly network: string;
  readonly amount: string;
  readonly asset: string;
  readonly payTo: string;
  readonly maxTimeoutSeconds: number;
  readonly extra: { readonly name?: unknown; readonly version?: unknown; readonly [field: string]: unknown };
  readonly [field: string]: unknown;
}

export interface PaymentRequired {
  readonly x402Version: number;
  readonly resource?: unknown;
  readonly accepts: readonly PaymentRequirements[];
}

export interface Authorization {
  readonly from: string;
  readonly to: string;
  readonly value: string;
  readonly validAfter: string;
  readonly validBefore: string;
  readonly nonce: string;
}

export interface ExactEvmPayload {
  readonly signature: string;
  readonly authorization: Authorization;
}

export interface Settled {
  readonly success: boolean;
  readonly transaction?: string;
  readonly payer?: string;
  readonly errorReason?: string;
}

const fromBase64Json = (encoded: string): unknown => JSON.parse(atob(encoded));
const toBase64Json = (value: unknown) => btoa(JSON.stringify(value));

const isPaymentRequired = (value: unknown): value is PaymentRequired =>
  typeof value === "object" && value !== null && Array.isArray((value as PaymentRequired).accepts);

export async function paymentRequired(response: Response): Promise<PaymentRequired | undefined> {
  const header = response.headers.get("payment-required");
  const parsed: unknown = header === null ? await response.json().catch(() => undefined) : fromBase64Json(header);
  return isPaymentRequired(parsed) ? parsed : undefined;
}

export function paymentHeaders(required: PaymentRequired, accepted: PaymentRequirements, payload: ExactEvmPayload): Record<string, string> {
  const signed = { x402Version: required.x402Version, resource: required.resource, accepted, payload };
  return required.x402Version >= 2
    ? { "payment-signature": toBase64Json(signed) }
    : { "x-payment": toBase64Json({ x402Version: 1, scheme: accepted.scheme, network: accepted.network, payload }) };
}

export function settlement(response: Response): Settled | undefined {
  const header = response.headers.get("payment-response") ?? response.headers.get("x-payment-response");
  return header === null ? undefined : (fromBase64Json(header) as Settled);
}
