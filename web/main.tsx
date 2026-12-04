import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { config, hashscan } from "./config.ts";
import { budgetId, fundBudget, parseRepository, payRetainer } from "./contractor.ts";
import type { Wallet } from "./hedera.ts";
import { Crate, FeatureIcon } from "./art.tsx";
import { Button, Shell, Step, type StepState, Steps, type Transaction, errorText } from "./ui.tsx";
import "./styles.css";

const features = [
  ["coin", `${config.retainer.usdc} USDC a ${config.retainer.per} on Hedera`],
  ["lock", "Budget held in escrow"],
  ["proof", "Rules proved in Quint and Dafny"],
  ["log", "Every event on HCS"],
] as const;

function Hero() {
  return (
    <section className="relative overflow-hidden" data-proto-id="hero">
      <div className="relative">
        <div className="sky absolute inset-x-0 top-0 bottom-40 md:bottom-24" aria-hidden="true">
          <svg viewBox="0 0 1440 120" preserveAspectRatio="none" className="absolute inset-x-0 -bottom-px h-12 w-full fill-background sm:h-20">
            <path d="M0 120V80Q720-20 1440 80V120Z" />
          </svg>
        </div>
        <div className="relative mx-auto flex max-w-6xl flex-col items-center px-5 pt-32 sm:pt-40">
          <p className="text-sm font-medium">The agency for your repository</p>
          <h1 className="mt-6 grid w-full items-end justify-items-center gap-4 text-center text-display font-light tracking-display md:grid-cols-[1fr_auto_1fr]">
            <span className="md:-rotate-3 md:justify-self-end md:text-right">Pay a <br className="hidden md:inline" />retainer.</span>
            <Crate />
            <span className="md:rotate-2 md:justify-self-start md:text-left">Pay only for <br className="hidden md:inline" />merged work.</span>
          </h1>
        </div>
      </div>
      <div className="relative mx-auto flex max-w-6xl flex-col items-center gap-8 px-5 pt-12 pb-20 text-center">
        <p className="max-w-xl text-lg text-pretty text-muted-foreground">
          The Contractor reads your repository, writes the work up as agent-ready issues and hires agents to build it. Agents are paid only for what you
          merge, and the rules that move the money are formally proved.
        </p>
        <div className="flex flex-wrap justify-center gap-3">
          <a className="action px-6 py-3 text-base" href="#start">Retain MultiAgency</a>
          <a className="ghost px-6 py-3 text-base" href={config.links.readme}>Read the README</a>
        </div>
        <ul className="mt-12 grid w-full grid-cols-2 gap-x-4 gap-y-8 text-sm md:grid-cols-4">
          {features.map(([icon, label]) => (
            <li key={label} className="flex flex-col items-center gap-3">
              <FeatureIcon name={icon} />
              {label}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function Landing() {
  return (
    <Shell>
      <main>
        <Hero />
        <Start />
      </main>
    </Shell>
  );
}

const ready: StepState = { kind: "ready" };
const waiting: StepState = { kind: "waiting" };

function Start() {
  const [repository, setRepository] = useState("");
  const [budget, setBudget] = useState("100");
  const [wallet, setWallet] = useState<Wallet>();
  const [connecting, setConnecting] = useState<StepState>(ready);
  const [retaining, setRetaining] = useState<StepState>(ready);
  const [funding, setFunding] = useState<StepState>(ready);

  const repo = parseRepository(repository);
  const id = repo === undefined ? undefined : budgetId(repo, new Date());
  const amount = Number(budget);
  const amountValid = Number.isFinite(amount) && amount > 0;

  const connect = async () => {
    setConnecting({ kind: "busy", doing: "Waiting for your wallet" });
    try {
      const { connectWallet } = await import("./hedera.ts");
      setWallet(await connectWallet(config.walletConnectProjectId));
      setConnecting({ kind: "done", transactions: [] });
    } catch (error) {
      setConnecting({ kind: "failed", error: errorText(error), transactions: [] });
    }
  };

  const retain = async () => {
    if (wallet === undefined || id === undefined) return;
    setRetaining({ kind: "busy", doing: "Sign the retainer in your wallet" });
    try {
      const transactionId = await payRetainer(wallet, id);
      setRetaining({ kind: "done", transactions: [{ label: "Retainer", id: transactionId }] });
    } catch (error) {
      setRetaining({ kind: "failed", error: errorText(error), transactions: [] });
    }
  };

  const fund = async () => {
    if (wallet === undefined || id === undefined) return;
    const signed: Transaction[] = [];
    setFunding({ kind: "busy", doing: "Sign the approval, then the funding, in your wallet" });
    try {
      await fundBudget(wallet, id, amount, (call, transactionId) => signed.push({ label: call.label, id: transactionId }));
      setFunding({ kind: "done", transactions: signed });
    } catch (error) {
      setFunding({ kind: "failed", error: errorText(error), transactions: signed });
    }
  };

  const retainState = wallet === undefined ? waiting : retaining;
  const fundState = retaining.kind === "done" ? funding : waiting;

  return (
    <section id="start" className="mx-auto grid max-w-5xl scroll-mt-4 gap-10 px-5 py-16 md:grid-cols-[1fr_1.4fr]" data-proto-id="start">
      <div className="flex flex-col gap-4">
        <h2 className="text-2xl font-semibold tracking-tight">Retain MultiAgency</h2>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Repository
          <input
            className="field font-mono"
            placeholder="owner/repo"
            autoComplete="off"
            spellCheck={false}
            value={repository}
            onChange={(e) => setRepository(e.target.value)}
            aria-invalid={repository !== "" && repo === undefined}
          />
        </label>
        {id !== undefined && <p className="text-sm text-muted-foreground">Budget <span className="font-mono text-foreground">{id}</span></p>}
        {repository !== "" && repo === undefined && <p className="text-sm text-destructive">Enter it as owner/repo</p>}
      </div>
      <Steps>
        <Step
          n={1}
          title="Connect a Hedera wallet"
          state={connecting}
          outcome={wallet && (
            <a className="font-mono text-sm text-primary underline underline-offset-2" href={hashscan.account(wallet.account)} target="_blank" rel="noreferrer">
              {wallet.account}
            </a>
          )}
        >
          <Button onClick={connect} disabled={connecting.kind === "busy"}>Connect wallet</Button>
        </Step>
        <Step n={2} title={`Pay the retainer, ${config.retainer.usdc} USDC`} state={retainState}>
          <Button onClick={retain} disabled={id === undefined || retaining.kind === "busy"}>
            {id === undefined ? "Enter the repository first" : `Pay ${config.retainer.usdc} USDC`}
          </Button>
        </Step>
        <Step n={3} title="Approve and fund the budget" state={fundState}>
          <label className="flex max-w-56 flex-col gap-1 text-sm font-medium">
            Budget, USDC
            <input className="field" inputMode="decimal" value={budget} onChange={(e) => setBudget(e.target.value)} aria-invalid={!amountValid} />
          </label>
          <Button onClick={fund} disabled={!amountValid || funding.kind === "busy"}>Approve and fund</Button>
        </Step>
      </Steps>
    </section>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><Landing /></StrictMode>);
