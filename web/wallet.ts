import { config } from "./config.ts";
import type { ContractCall } from "../src/chain/calls.ts";
import { ADDRESS, TRANSACTION_HASH } from "../src/chain/rpc.ts";
import type { Authorization, ExactEvmPayload, PaymentRequirements } from "./x402.ts";

export interface Wallet {
  readonly account: string;
  readonly provider: Eip1193;
}

const SIGNATURE = /^0x[0-9a-f]{130}$/;
const VALID_FROM_SECONDS = 600;
const UNKNOWN_CHAIN = 4902;

const hexOf = (value: number | bigint) => `0x${value.toString(16)}`;
const hexBytes = (bytes: Uint8Array) => `0x${[...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;

const browserWallet = (): Eip1193 => {
  if (window.ethereum === undefined) throw new Error(`No browser wallet found. Install one that holds an account on ${config.chain.name}.`);
  return window.ethereum;
};

const accountOf = (answer: unknown): string | undefined => {
  const first: unknown = Array.isArray(answer) ? answer[0] : undefined;
  return typeof first === "string" && ADDRESS.test(first.toLowerCase()) ? first.toLowerCase() : undefined;
};

async function onChain(provider: Eip1193): Promise<void> {
  const chainId = hexOf(config.chain.id);
  if (String(await provider.request({ method: "eth_chainId" })).toLowerCase() === chainId) return;
  await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId }] }).catch((error: unknown) => {
    if ((error as { readonly code?: unknown }).code === UNKNOWN_CHAIN) throw new Error(`Your wallet doesn't know ${config.chain.name} yet. Add it in your wallet and try again.`);
    throw error;
  });
}

export async function connectWallet(): Promise<Wallet> {
  const provider = browserWallet();
  const account = accountOf(await provider.request({ method: "eth_requestAccounts" }));
  if (account === undefined) throw new Error("The wallet connected no account");
  await onChain(provider);
  return { account, provider };
}

export async function restoreWallet(): Promise<Wallet | undefined> {
  const provider = window.ethereum;
  const account = provider === undefined ? undefined : accountOf(await provider.request({ method: "eth_accounts" }));
  return provider === undefined || account === undefined ? undefined : { account, provider };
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

export async function signPayment(wallet: Wallet, requirements: PaymentRequirements): Promise<ExactEvmPayload> {
  await onChain(wallet.provider);
  const typed = transferAuthorization(requirements, wallet.account, hexBytes(crypto.getRandomValues(new Uint8Array(32))), Math.floor(Date.now() / 1000));
  const signed = signature(await wallet.provider.request({ method: "eth_signTypedData_v4", params: [wallet.account, JSON.stringify(typed)] }));
  return { signature: signed, authorization: typed.message };
}
