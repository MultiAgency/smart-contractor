import {
  DAppConnector,
  type DAppSigner,
  HederaChainId,
  HederaJsonRpcMethod,
  HederaSessionEvent,
} from "@hashgraph/hedera-wallet-connect";
import { AccountId, LedgerId, TokenId, TransactionId, TransferTransaction, Hbar } from "@hiero-ledger/sdk";

export const network = {
  caip2: "hedera:testnet",
  hashscan: "https://hashscan.io/testnet",
  mirror: "https://testnet.mirrornode.hedera.com",
  usdc: "0.0.429274",
  node: "0.0.3",
} as const;

export interface PaymentRequirements {
  readonly scheme: "exact";
  readonly network: string;
  readonly amount: string;
  readonly asset: string;
  readonly payTo: string;
  readonly maxTimeoutSeconds: number;
  readonly extra: { readonly feePayer: string; readonly [field: string]: unknown };
  readonly [field: string]: unknown;
}

export interface Wallet {
  readonly account: string;
  readonly signer: DAppSigner;
  readonly disconnect: () => Promise<void>;
}

let connector: DAppConnector | undefined;

export async function connectWallet(projectId: string): Promise<Wallet> {
  connector ??= new DAppConnector(
    { name: "Smart Contractor", description: "Pay MultiAgency's retainer on Hedera", url: location.origin, icons: [`${location.origin}/icon.svg`] },
    LedgerId.TESTNET,
    projectId,
    Object.values(HederaJsonRpcMethod),
    [HederaSessionEvent.ChainChanged, HederaSessionEvent.AccountsChanged],
    [HederaChainId.Testnet],
  );
  if (connector.walletConnectClient === undefined) await connector.init({ logger: "error" });
  if (connector.signers.length === 0) await connector.openModal(undefined, true);
  const signer = connector.signers[0];
  if (signer === undefined) throw new Error("the wallet connected no Hedera testnet account");
  const live = connector;
  return { account: signer.getAccountId().toString(), signer, disconnect: () => live.disconnectAll() };
}

/** The x402 `exact` payload for Hedera: a transfer paid for by the facilitator, signed by the payer's wallet. */
export async function signPayment(wallet: Wallet, requirements: PaymentRequirements): Promise<{ readonly transaction: string; readonly transactionId: string }> {
  const payer = AccountId.fromString(wallet.account);
  const payTo = AccountId.fromString(requirements.payTo);
  const amount = BigInt(requirements.amount);
  const transfer = new TransferTransaction()
    .setTransactionId(TransactionId.generate(AccountId.fromString(requirements.extra.feePayer)))
    .setNodeAccountIds([AccountId.fromString(network.node)])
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

export const hashscanTransaction = (transactionId: string) => `${network.hashscan}/transaction/${transactionId}`;
export const hashscanAccount = (account: string) => `${network.hashscan}/account/${account}`;

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}
