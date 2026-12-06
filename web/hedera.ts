import {
  DAppConnector,
  type DAppSigner,
  HederaChainId,
  HederaJsonRpcMethod,
  HederaSessionEvent,
} from "@hashgraph/hedera-wallet-connect";
import {
  AccountId,
  ContractExecuteTransaction,
  ContractId,
  Hbar,
  LedgerId,
  TokenId,
  TransactionId,
  TransferTransaction,
} from "@hiero-ledger/sdk";
import { config } from "./config.ts";
import type { ContractCall } from "../src/hedera/calls.ts";
import type { PaymentRequirements } from "./x402.ts";

const submitNode = AccountId.fromString("0.0.3");

export interface Wallet {
  readonly account: string;
  readonly signer: DAppSigner;
  readonly disconnect: () => Promise<void>;
}

let connector: DAppConnector | undefined;

async function ready(projectId: string): Promise<DAppConnector> {
  if (projectId === "") throw new Error("No WalletConnect project id is configured");
  const mainnet = config.networkName === "mainnet";
  connector ??= new DAppConnector(
    { name: "Smart Contractor", description: "Retain MultiAgency and fund a work budget on Hedera", url: location.origin, icons: [`${location.origin}/icon.svg`] },
    mainnet ? LedgerId.MAINNET : LedgerId.TESTNET,
    projectId,
    Object.values(HederaJsonRpcMethod),
    [HederaSessionEvent.ChainChanged, HederaSessionEvent.AccountsChanged],
    [mainnet ? HederaChainId.Mainnet : HederaChainId.Testnet],
  );
  if (connector.walletConnectClient === undefined) await connector.init({ logger: "error" });
  return connector;
}

function walletOf(live: DAppConnector): Wallet | undefined {
  const signer = live.signers[0];
  return signer === undefined ? undefined : { account: signer.getAccountId().toString(), signer, disconnect: () => live.disconnectAll() };
}

export async function connectWallet(projectId: string): Promise<Wallet> {
  const live = await ready(projectId);
  if (live.signers.length === 0) await live.openModal(undefined, true);
  const wallet = walletOf(live);
  if (wallet === undefined) throw new Error(`The wallet connected no Hedera ${config.networkName} account`);
  return wallet;
}

/** The wallet this browser already connected, from its saved WalletConnect session, without asking again; undefined when there is none. */
export async function restoreWallet(projectId: string): Promise<Wallet | undefined> {
  return walletOf(await ready(projectId));
}

/** The x402 `exact` payload for Hedera: a transfer whose fee the facilitator pays, signed by the payer's wallet. */
export async function signPayment(wallet: Wallet, requirements: PaymentRequirements): Promise<{ readonly transaction: string; readonly transactionId: string }> {
  const payer = AccountId.fromString(wallet.account);
  const payTo = AccountId.fromString(requirements.payTo);
  const amount = BigInt(requirements.amount);
  const transfer = new TransferTransaction()
    .setTransactionId(TransactionId.generate(AccountId.fromString(requirements.extra.feePayer)))
    .setNodeAccountIds([submitNode])
    .setTransactionMemo("Smart Contractor retainer");
  if (requirements.asset === "0.0.0") {
    transfer.addHbarTransfer(payer, Hbar.fromTinybars((-amount).toString())).addHbarTransfer(payTo, Hbar.fromTinybars(amount.toString()));
  } else {
    const token = TokenId.fromString(requirements.asset);
    transfer.addTokenTransfer(token, payer, -amount).addTokenTransfer(token, payTo, amount);
  }
  const signed = await wallet.signer.signTransaction(transfer.freeze());
  return { transaction: bytesToBase64(signed.toBytes()), transactionId: transfer.transactionId?.toString() ?? "" };
}

/** Signs and submits one contract call the Contractor handed back, and waits for its receipt. */
export async function executeCall(wallet: Wallet, call: ContractCall, attempt = 0): Promise<string> {
  const transaction = new ContractExecuteTransaction()
    .setContractId(ContractId.fromString(call.contractId))
    .setGas(call.gas)
    .setFunctionParameters(hexToBytes(call.data))
    .setTransactionId(TransactionId.generate(AccountId.fromString(wallet.account)))
    .setNodeAccountIds([submitNode])
    .freeze();
  try {
    const response = await transaction.executeWithSigner(wallet.signer);
    await response.getReceiptWithSigner(wallet.signer);
    return response.transactionId.toString();
  } catch (error) {
    if (attempt === 0 && /TRANSACTION_EXPIRED/.test(String(error instanceof Error ? error.message : JSON.stringify(error)))) return executeCall(wallet, call, 1);
    throw error;
  }
}

/** Signs a challenge with the account's key, as the wallet's `hedera_signMessage`. */
export async function signMessage(wallet: Wallet, message: string): Promise<{ readonly publicKey: string; readonly signature: string }> {
  const [signed] = await wallet.signer.sign([new TextEncoder().encode(message)]);
  if (signed === undefined) throw new Error("The wallet returned no signature");
  return { publicKey: signed.publicKey.toStringDer(), signature: bytesToBase64(signed.signature) };
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function hexToBytes(hex: string): Uint8Array {
  const digits = hex.replace(/^0x/, "");
  return Uint8Array.from(digits.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));
}
