// spec/work/index.md, "A link is stored only when both GitHub's word for the login and the account's signature check out, and changes only with a newer one of each"
import { verifyMessage } from "ethers";

export const CHALLENGE_MS = 600_000;

export const challengeText = (login: string, account: string, nonce: string, expires: number): string =>
  `Smart Contractor: link GitHub login @${login} to account ${account}.\nNonce: ${nonce}\nExpires: ${new Date(expires).toISOString()}`;

// spec/work/index.md, "Story: Link an agent's accounts"
export const statementText = (login: string, account: string): string => `GitHub @${login.toLowerCase()} is paid at ${account.toLowerCase()} by Smart Contractor`;

const SIGNATURE = /^0x[0-9a-f]{130}$/i;

export const signedBy = (account: string, message: string, signature: string): boolean => {
  if (!SIGNATURE.test(signature)) return false;
  try {
    return verifyMessage(message, signature).toLowerCase() === account.toLowerCase();
  } catch {
    return false;
  }
};
