import { PrivateKey } from "@hiero-ledger/sdk";
import type { PaymentPayload, PaymentRequirements } from "@x402/core/types";
import { createClientHederaSigner, HBAR_ASSET_ID, HEDERA_TESTNET_USDC } from "@x402/hedera";
import { ExactHederaScheme } from "@x402/hedera/exact/client";
import { describe, expect, it } from "vitest";
import { payerOf } from "../src/paywall.ts";

const buyer = "0.0.11716642";
const signer = createClientHederaSigner(buyer, PrivateKey.generateECDSA());

async function payment(asset: string): Promise<PaymentPayload> {
  const requirements: PaymentRequirements = {
    scheme: "exact",
    network: "hedera:testnet",
    asset,
    amount: "2000",
    payTo: "0.0.11716572",
    maxTimeoutSeconds: 60,
    extra: { feePayer: "0.0.7162784" },
  };
  const { payload } = await new ExactHederaScheme(signer).createPaymentPayload(2, requirements);
  return { x402Version: 2, accepted: requirements, payload } as PaymentPayload;
}

describe("payerOf", () => {
  it("names the buyer of a USDC payment, not the fee payer", async () => {
    expect(payerOf(await payment(HEDERA_TESTNET_USDC), HEDERA_TESTNET_USDC)).toBe(buyer);
  });

  it("names the buyer of an HBAR payment", async () => {
    expect(payerOf(await payment(HBAR_ASSET_ID), HBAR_ASSET_ID)).toBe(buyer);
  });

  it("names nobody when the payment moves another asset", async () => {
    expect(payerOf(await payment(HBAR_ASSET_ID), HEDERA_TESTNET_USDC)).toBeUndefined();
  });

  it("names nobody for a payload that is not a cryptoTransfer", () => {
    expect(payerOf({ x402Version: 2, payload: { authorization: "0x" } } as unknown as PaymentPayload, HBAR_ASSET_ID)).toBeUndefined();
  });
});
