import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { config, hashscan } from "./config.ts";
import { type Wallet, connectWallet, signPayment } from "./hedera.ts";
import { type PaymentRequirements, facilitator, settle, settledTransactionId } from "./x402.ts";
import "./styles.css";

type Step =
  | { readonly kind: "idle" }
  | { readonly kind: "busy"; readonly what: string }
  | { readonly kind: "paid"; readonly transactionId: string }
  | { readonly kind: "failed"; readonly error: string };

const query = new URLSearchParams(location.search);

function Proof() {
  const [projectId, setProjectId] = useState(query.get("wc") ?? import.meta.env.VITE_WALLETCONNECT_PROJECT_ID ?? "");
  const [payTo, setPayTo] = useState(query.get("payTo") ?? "0.0.11716572");
  const [asset, setAsset] = useState(config.network.usdc as string);
  const [amount, setAmount] = useState("10000");
  const [wallet, setWallet] = useState<Wallet>();
  const [step, setStep] = useState<Step>({ kind: "idle" });

  const run = (what: string, action: () => Promise<Step | void>) => async () => {
    setStep({ kind: "busy", what });
    try {
      setStep((await action()) ?? { kind: "idle" });
    } catch (error) {
      setStep({ kind: "failed", error: error instanceof Error ? error.message : String(error) });
    }
  };

  const connect = run("Connecting", async () => setWallet(await connectWallet(projectId)));

  const pay = run("Waiting for the wallet to sign", async () => {
    if (wallet === undefined) return;
    const requirements: PaymentRequirements = {
      scheme: "exact",
      network: config.network.caip2,
      amount,
      asset,
      payTo,
      maxTimeoutSeconds: 120,
      extra: { feePayer: facilitator.testnet.feePayer },
    };
    const payload = await signPayment(wallet, requirements);
    setStep({ kind: "busy", what: "Settling through the facilitator" });
    const settled = await settle(requirements, { transaction: payload.transaction });
    return { kind: "paid", transactionId: settledTransactionId(settled, payload.transactionId) };
  });

  return (
    <main className="mx-auto flex max-w-xl flex-col gap-4 p-6">
      <h1 className="text-2xl font-semibold">x402 on Hedera testnet, from a browser wallet</h1>
      <label className="flex flex-col gap-1">
        WalletConnect project id
        <input className="field" value={projectId} onChange={(e) => setProjectId(e.target.value)} />
      </label>
      {wallet === undefined ? (
        <button className="action" disabled={projectId === "" || step.kind === "busy"} onClick={connect}>Connect wallet</button>
      ) : (
        <p>Connected: {wallet.account}</p>
      )}
      <label className="flex flex-col gap-1">
        Pay to
        <input className="field" placeholder="0.0.x" value={payTo} onChange={(e) => setPayTo(e.target.value)} />
      </label>
      <label className="flex flex-col gap-1">
        Asset
        <select className="field" value={asset} onChange={(e) => setAsset(e.target.value)}>
          <option value={config.network.usdc}>USDC ({config.network.usdc})</option>
          <option value="0.0.0">HBAR</option>
        </select>
      </label>
      <label className="flex flex-col gap-1">
        Amount, in the asset's smallest unit
        <input className="field" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} />
      </label>
      <button className="action" disabled={wallet === undefined || payTo === "" || step.kind === "busy"} onClick={pay}>Sign and pay</button>
      {step.kind === "busy" && <p>{step.what}…</p>}
      {step.kind === "paid" && (
        <p>
          Paid: <a className="underline" href={hashscan.transaction(step.transactionId)} target="_blank" rel="noreferrer">{step.transactionId}</a>
        </p>
      )}
      {step.kind === "failed" && <p className="text-destructive">{step.error}</p>}
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><Proof /></StrictMode>);
