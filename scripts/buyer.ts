// A test buyer: asks for HBAR's price and pays for it over x402 on Hedera testnet.
// npm run buyer -- [url] [hbar|usdc]   (default: the local `wrangler dev` server, paying in HBAR)
import { PrivateKey } from "@hiero-ledger/sdk";
import { decodePaymentResponseHeader, wrapFetchWithPayment, x402Client } from "@x402/fetch";
import { createClientHederaSigner, HBAR_ASSET_ID, HEDERA_TESTNET_CAIP2 } from "@x402/hedera";
import { ExactHederaScheme } from "@x402/hedera/exact/client";

const [base = "http://localhost:8787", currency = "hbar"] = process.argv.slice(2);
const { BUYER_ACCOUNT, BUYER_KEY } = process.env;
if (!BUYER_ACCOUNT || !BUYER_KEY) throw new Error("BUYER_ACCOUNT and BUYER_KEY are missing: run `npm run setup` first");

if (currency !== "hbar" && currency !== "usdc") throw new Error(`pay in hbar or usdc, not ${currency}`);
const client = new x402Client((_, accepts) => {
  const chosen = accepts.find((r) => (r.asset === HBAR_ASSET_ID) === (currency === "hbar"));
  if (!chosen) throw new Error(`the seller does not take ${currency}`);
  return chosen;
})
  // x402 clients pay only in assets they know (USDC on Hedera) unless told otherwise: allow HBAR, at most 0.1 per payment.
  .setSpendControls({ allowedAssets: [{ network: HEDERA_TESTNET_CAIP2, asset: HBAR_ASSET_ID, maxAmountPerPayment: "10000000" }] })
  .register(HEDERA_TESTNET_CAIP2, new ExactHederaScheme(createClientHederaSigner(BUYER_ACCOUNT, PrivateKey.fromStringECDSA(BUYER_KEY))));

const started = Date.now();
const response = await wrapFetchWithPayment(fetch, client)(`${base}/price?token=HBAR`);
const receipt = response.headers.get("payment-response");
console.log(response.status, `${Date.now() - started} ms`);
console.log(JSON.stringify(await response.json(), null, 2));
if (receipt) console.log("payment:", decodePaymentResponseHeader(receipt));
