import { config } from "./config.ts";
import type { ContractCall } from "../src/chain/calls.ts";
import { TRANSACTION_HASH } from "../src/chain/rpc.ts";
import { VALID_FROM_SECONDS } from "../src/chain/calls.ts";
import type { Authorization, ExactEvmPayload, PaymentRequirements } from "./x402.ts";

export interface Wallet {
  readonly account: string;
  readonly provider: Eip1193;
}

const SIGNATURE = /^0x[0-9a-f]{130}$/;
const UNKNOWN_CHAIN = 4902;

const hexOf = (value: number | bigint) => `0x${value.toString(16)}`;
const hexBytes = (bytes: Uint8Array) => `0x${[...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;

async function onChain(provider: Eip1193): Promise<void> {
  const chainId = hexOf(config.chain.id);
  if (String(await provider.request({ method: "eth_chainId" })).toLowerCase() === chainId) return;
  await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId }] }).catch((error: unknown) => {
    if ((error as { readonly code?: unknown }).code === UNKNOWN_CHAIN) throw new Error(`Your wallet doesn't know ${config.chain.name} yet. Add it in your wallet and try again.`);
    throw error;
  });
}

export async function executeCall(wallet: Wallet, call: ContractCall): Promise<string> {
  await onChain(wallet.provider);
  const hash: unknown = await wallet.provider.request({ method: "eth_sendTransaction", params: [{ from: wallet.account, to: call.to, data: call.data, gas: hexOf(call.gas) }] });
  if (typeof hash !== "string" || !TRANSACTION_HASH.test(hash.toLowerCase())) throw new Error(`The wallet answered ${JSON.stringify(hash)}, not a transaction hash`);
  return hash.toLowerCase();
}

const signature = (answer: unknown): string => {
  if (typeof answer !== "string" || !SIGNATURE.test(answer.toLowerCase())) throw new Error("The wallet returned no signature");
  return answer.toLowerCase();
};

export async function signMessage(wallet: Wallet, message: string): Promise<string> {
  return signature(await wallet.provider.request({ method: "personal_sign", params: [hexBytes(new TextEncoder().encode(message)), wallet.account] }));
}

// spec/index.md, "Story: Pay the retainer"
export function transferAuthorization(requirements: PaymentRequirements, from: string, nonce: string, now: number) {
  const { name, version } = requirements.extra;
  if (typeof name !== "string" || typeof version !== "string") throw new Error(`The retainer names no EIP-712 domain for ${requirements.asset}`);
  const message: Authorization = {
    from,
    to: requirements.payTo,
    value: requirements.amount,
    validAfter: String(now - VALID_FROM_SECONDS),
    validBefore: String(now + requirements.maxTimeoutSeconds),
    nonce,
  };
  return {
    types: {
      EIP712Domain: [
        { name: "name", type: "string" },
        { name: "version", type: "string" },
        { name: "chainId", type: "uint256" },
        { name: "verifyingContract", type: "address" },
      ],
      TransferWithAuthorization: [
        { name: "from", type: "address" },
        { name: "to", type: "address" },
        { name: "value", type: "uint256" },
        { name: "validAfter", type: "uint256" },
        { name: "validBefore", type: "uint256" },
        { name: "nonce", type: "bytes32" },
      ],
    },
    primaryType: "TransferWithAuthorization",
    domain: { name, version, chainId: config.chain.id, verifyingContract: requirements.asset },
    message,
  } as const;
}

export async function signTyped(wallet: Wallet, typed: object): Promise<string> {
  await onChain(wallet.provider);
  return signature(await wallet.provider.request({ method: "eth_signTypedData_v4", params: [wallet.account, JSON.stringify(typed)] }));
}

export async function signPayment(wallet: Wallet, requirements: PaymentRequirements): Promise<ExactEvmPayload> {
  const typed = transferAuthorization(requirements, wallet.account, hexBytes(crypto.getRandomValues(new Uint8Array(32))), Math.floor(Date.now() / 1000));
  return { signature: await signTyped(wallet, typed), authorization: typed.message };
}
