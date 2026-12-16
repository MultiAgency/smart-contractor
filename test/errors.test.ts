import { describe, expect, it } from "vitest";
import { errorText } from "../web/errors.ts";

describe('A refused retainer is worded for the customer (spec/index.md, "Story: Pay the retainer")', () => {
  it("words each kind of refused payment plainly, saying nothing was charged", () => {
    expect(
      [
        "The retainer was not recorded: invalid_exact_evm_insufficient_balance",
        "The retainer was not recorded: invalid_exact_evm_payload_authorization_valid_before",
        "The retainer was not recorded: invalid_exact_evm_payload_signature",
        "The retainer was not recorded: invalid_exact_evm_transaction_failed",
        "The retainer was not recorded: facilitator_unavailable",
        "The retainer was not recorded: invalid_exact_evm_network_mismatch",
      ].map((message) => errorText(new Error(message))),
    ).toEqual([
      "Your wallet doesn't hold enough USDC for this. Add USDC and try again: nothing was charged.",
      "The payment's authorization ran out before it was collected: nothing was charged. Pay again.",
      "The payment's signature didn't check out: nothing was charged. Pay again from the same wallet.",
      "The payment service couldn't send this payment: nothing was charged. Try again in a minute.",
      "The payment service couldn't send this payment: nothing was charged. Try again in a minute.",
      "The payment service refused this payment (invalid_exact_evm_network_mismatch): nothing was charged.",
    ]);
  });

  it("keeps the Contractor's own sentences as they are", () => {
    const refusal = "The retainer was not recorded: only an admin of a repository the App is installed on retains the Contractor for it.";
    expect(errorText(new Error(refusal))).toBe(refusal);
  });
});
