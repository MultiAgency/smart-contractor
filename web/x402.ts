import { network, type PaymentRequirements } from "./hedera.ts";

export const facilitator = {
  url: "https://api.testnet.blocky402.com",
  feePayer: "0.0.7162784",
} as const;

interface Settled {
  readonly success: boolean;
  readonly transaction?: string;
  readonly transactionId?: string;
  readonly errorReason?: string;
  readonly errorMessage?: string;
}

export async function settle(requirements: PaymentRequirements, payload: { readonly transaction: string }): Promise<Settled> {
  const response = await fetch(`${facilitator.url}/settle`, {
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
    throw new Error(`the facilitator refused the payment on ${network.caip2}: ${settled.errorReason ?? response.status} ${settled.errorMessage ?? ""}`.trim());
  }
  return settled;
}

export const settledTransactionId = (settled: Settled, signed: string) => settled.transactionId ?? settled.transaction ?? signed;
