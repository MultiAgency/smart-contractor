const CODE = String.raw`\b(?:invalid|unexpected|unsupported)_[a-z0-9_]*`;

const KNOWN_ERRORS: readonly (readonly [RegExp, string])[] = [
  [/insufficient funds|transfer amount exceeds balance/i, "Your wallet doesn't hold enough to cover this, or the gas for it. Top it up and try again."],
  [/insufficient_balance/i, "Your wallet doesn't hold enough USDC for this. Add USDC and try again: nothing was charged."],
  [/user rejected|user denied|rejected the request|"code":4001/i, "You declined the request in your wallet."],
  [new RegExp(`${CODE}(?:expired|valid_before|valid_after|not_yet_valid)\\b`), "The payment's authorization ran out before it was collected: nothing was charged. Pay again."],
  [new RegExp(`${CODE}signature\\b`), "The payment's signature didn't check out: nothing was charged. Pay again from the same wallet."],
  [new RegExp(`\\bfacilitator_unavailable\\b|${CODE}(?:transaction_failed|transaction_reverted|simulation_failed)\\b`), "The payment service couldn't send this payment: nothing was charged. Try again in a minute."],
];

const UNKNOWN_CODE = new RegExp(`${CODE}\\b`);

export const errorText = (error: unknown) => {
  const raw = error instanceof Error ? error.message : typeof error === "string" ? error : JSON.stringify(error) ?? String(error);
  const known = KNOWN_ERRORS.find(([pattern]) => pattern.test(raw));
  if (known !== undefined) return known[1];
  const code = UNKNOWN_CODE.exec(raw)?.[0];
  if (code !== undefined) return `The payment service refused this payment (${code}): nothing was charged.`;
  return raw.length > 300 ? `${raw.slice(0, 300)}…` : raw;
};
