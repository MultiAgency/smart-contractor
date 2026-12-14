const KNOWN_ERRORS: readonly (readonly [RegExp, string])[] = [
  [/insufficient funds|transfer amount exceeds balance/i, "Your wallet doesn't hold enough to cover this, or the gas for it. Top it up and try again."],
  [/insufficient_balance/i, "Your wallet doesn't hold enough USDC for this. Add USDC and try again: nothing was charged."],
  [/user rejected|user denied|rejected the request|"code":4001/i, "You declined the request in your wallet."],
];

export const errorText = (error: unknown) => {
  const raw = error instanceof Error ? error.message : typeof error === "string" ? error : JSON.stringify(error) ?? String(error);
  const known = KNOWN_ERRORS.find(([pattern]) => pattern.test(raw));
  if (known === undefined) return raw.length > 300 ? `${raw.slice(0, 300)}…` : raw;
  return known[1];
};
