// spec/work/index.md, "A link is stored only when both the GitHub sign-in and the account's signature check out, and changes only with a new sign-in and signature"
import { PublicKey } from "@hiero-ledger/sdk-x402";
import type { AccountKey } from "./mirror.ts";

export const CHALLENGE_MS = 600_000;

export const challengeText = (login: string, account: string, nonce: string, expires: number): string =>
  `Smart Contractor: link GitHub login @${login} to Hedera account ${account}.\nNonce: ${nonce}\nExpires: ${new Date(expires).toISOString()}`;

export const signedBytes = (message: string): Uint8Array => new TextEncoder().encode(`\x19Hedera Signed Message:\n${message.length}${message}`);

export const signedBy = (key: AccountKey, message: string, signature: Uint8Array): boolean => {
  if (signature.length !== 64) return false;
  const bytes = Uint8Array.from(Buffer.from(key.key, "hex"));
  try {
    const publicKey = key.type === "ED25519" ? PublicKey.fromBytesED25519(bytes) : PublicKey.fromBytesECDSA(bytes);
    return publicKey.verify(signedBytes(message), signature);
  } catch {
    return false;
  }
};
