const KNOWN_ERRORS: readonly (readonly [RegExp, string])[] = [
  [/TRANSACTION_EXPIRED/, "The wallet took too long to approve, so the transaction expired. Try again and approve within two minutes."],
  [/INSUFFICIENT_TOKEN_BALANCE|INSUFFICIENT_ACCOUNT_BALANCE|INSUFFICIENT_PAYER_BALANCE/, "Your wallet doesn't hold enough to cover this. Top it up and try again."],
  [/TOKEN_NOT_ASSOCIATED_TO_ACCOUNT/, "Your wallet hasn't associated USDC yet. Associate it in your wallet and try again."],
  [/user rejected|USER_REJECT|rejected the request/i, "You declined the request in your wallet."],
];

export const errorText = (error: unknown) => {
  const raw = error instanceof Error ? error.message : typeof error === "string" ? error : JSON.stringify(error) ?? String(error);
  const known = KNOWN_ERRORS.find(([pattern]) => pattern.test(raw));
  if (known === undefined) return raw.length > 300 ? `${raw.slice(0, 300)}…` : raw;
  console.error(error);
  return known[1];
};
